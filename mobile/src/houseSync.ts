import type { SQLiteDatabase } from 'expo-sqlite';
import type { LocationItem } from './locationItems';

type SyncHouse = Omit<LocationItem, 'id'> & { syncId: string; revision: number };
type OutboxEntry = { syncId: string; operationId: string; payload: string };
type PendingHouse = Omit<SyncHouse, 'criteria'> & { criterionValues: string; pendingId: string };

const configuredUrl = process.env.EXPO_PUBLIC_REFLO_SYNC_URL?.trim();
export const syncUrl = configuredUrl && /^http:\/\/127\.0\.0\.1:\d+$/.test(configuredUrl) ? configuredUrl : undefined;

async function request(url: string, init?: RequestInit) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function countHouseConflicts(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ count: number }>('SELECT count(*) AS count FROM house_outbox WHERE conflict IS NOT NULL');
  return row?.count ?? 0;
}

async function nextUpload(db: SQLiteDatabase) {
  let upload: OutboxEntry | null = null;
  await db.withExclusiveTransactionAsync(async (tx) => {
    upload = await tx.getFirstAsync<OutboxEntry>('SELECT syncId, operationId, payload FROM house_outbox WHERE conflict IS NULL LIMIT 1');
    if (upload) return;
    const pending = await tx.getFirstAsync<PendingHouse>(`
      SELECT syncId, listId, longitude, latitude, name, listingUrl, notes, criterionValues, revision, pendingId
      FROM location_items WHERE pendingId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM house_outbox WHERE house_outbox.syncId = location_items.syncId)
      ORDER BY id LIMIT 1
    `);
    if (!pending) return;
    const { pendingId, criterionValues, ...house } = pending;
    const payload = JSON.stringify({ operationId: pendingId, house: { ...house, criteria: JSON.parse(criterionValues) } });
    upload = { syncId: house.syncId, operationId: pendingId, payload };
    await tx.runAsync('INSERT INTO house_outbox (syncId, operationId, payload) VALUES (?, ?, ?)', house.syncId, pendingId, payload);
  });
  return upload as OutboxEntry | null;
}

export async function syncHouses(db: SQLiteDatabase, url: string) {
  for (let upload = await nextUpload(db); upload; upload = await nextUpload(db)) {
    const { syncId, operationId, payload } = upload;
    const response = await request(`${url}/api/house-uploads`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload,
    });
    if (response.status === 409) {
      const { server } = await response.json() as { server: SyncHouse | null };
      await db.runAsync('UPDATE house_outbox SET conflict = ? WHERE syncId = ?', JSON.stringify(server), syncId);
      continue;
    }
    if (!response.ok) throw new Error('Upload failed');
    const { revision } = await response.json() as { revision: number };
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync(`
        UPDATE location_items SET revision = ?, pendingId = CASE WHEN pendingId = ? THEN NULL ELSE pendingId END
        WHERE syncId = ?
      `, revision, operationId, syncId);
      await tx.runAsync('DELETE FROM house_outbox WHERE syncId = ?', syncId);
    });
  }

  const response = await request(`${url}/api/houses`);
  if (!response.ok) throw new Error('Download failed');
  const houses = await response.json() as SyncHouse[];
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const house of houses) {
      await tx.runAsync(`
        INSERT INTO location_items
          (syncId, listId, longitude, latitude, name, listingUrl, notes, criterionValues, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(syncId) DO UPDATE SET listId = excluded.listId, longitude = excluded.longitude,
          latitude = excluded.latitude, name = excluded.name, listingUrl = excluded.listingUrl,
          notes = excluded.notes, criterionValues = excluded.criterionValues, revision = excluded.revision
        WHERE location_items.pendingId IS NULL AND excluded.revision > location_items.revision
      `, house.syncId, house.listId, house.longitude, house.latitude, house.name,
      house.listingUrl, house.notes, JSON.stringify(house.criteria), house.revision);
    }
  });
}
