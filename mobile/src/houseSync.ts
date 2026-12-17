import type { SQLiteDatabase } from 'expo-sqlite';
import type { LocationItem } from './locationItems';
import { withLocationAccess } from './locationAccess';

type SyncHouse = Omit<LocationItem, 'id'> & { syncId: string };
type OutboxEntry = { syncId: string; operationId: string; payload: string };
type PendingHouse = Omit<SyncHouse, 'criteria' | 'archived'> & { criterionValues: string; pendingId: string; archived: number };

const configuredUrl = process.env.EXPO_PUBLIC_REFLO_SYNC_URL?.trim();
export const syncUrl = configuredUrl && /^http:\/\/127\.0\.0\.1:\d+$/.test(configuredUrl) ? configuredUrl : undefined;

export class TransientSyncError extends Error {}
export class SyncSessionError extends Error {}
export class SyncWorkspaceError extends Error {}

async function request<T>(
  url: string,
  init: RequestInit,
  consume: (response: Response) => T | Promise<T>,
  timeoutMs = 10000,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new TransientSyncError('Sync request timed out'));
      controller.abort();
    }, timeoutMs);
  });
  async function fetchAndConsume() {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: controller.signal });
    } catch {
      throw new TransientSyncError('Could not reach the server');
    }
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
      throw new TransientSyncError('Server temporarily unavailable');
    }
    if (response.status === 401) throw new SyncSessionError('Sign in required');
    if (response.status === 403) throw new SyncWorkspaceError('Workspace access denied');
    return consume(response);
  }
  try {
    // Keep the deadline through body parsing even if abort does not settle a stalled read.
    return await Promise.race([fetchAndConsume(), deadline]);
  } finally {
    clearTimeout(timeout);
  }
}

export async function canReachSync(url: string) {
  try {
    return await request(`${url}/health`, { method: 'HEAD' }, (response) => response.ok, 1500);
  } catch {
    return false;
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new TransientSyncError('Incomplete sync response');
  }
}

export async function getSyncMembership(url: string, token: string) {
  const membership = await request(`${url}/api/session`, { headers: { Authorization: `Bearer ${token}` } }, (response) => {
    if (!response.ok) throw new SyncSessionError('Could not sign in');
    return readResponse<{ accountId: string; workspaceId: string }>(response);
  });
  if (![membership.accountId, membership.workspaceId].every((id) => typeof id === 'string' && id.length > 0)) {
    throw new SyncSessionError('Invalid local workspace');
  }
  return membership;
}

export async function countHouseConflicts(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ count: number }>('SELECT count(*) AS count FROM house_outbox WHERE conflict IS NOT NULL');
  return row?.count ?? 0;
}

async function nextUpload(db: SQLiteDatabase) {
  let upload: OutboxEntry | null = null;
  await withLocationAccess(db, () => db.withExclusiveTransactionAsync(async (tx) => {
    upload = await tx.getFirstAsync<OutboxEntry>('SELECT syncId, operationId, payload FROM house_outbox WHERE conflict IS NULL LIMIT 1');
    if (upload) return;
    const pending = await tx.getFirstAsync<PendingHouse>(`
      SELECT syncId, listId, longitude, latitude, name, listingUrl, notes, criterionValues, revision, pendingId, archived
      FROM location_items WHERE pendingId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM house_outbox WHERE house_outbox.syncId = location_items.syncId)
      ORDER BY id LIMIT 1
    `);
    if (!pending) return;
    const { pendingId, criterionValues, archived, ...house } = pending;
    const payload = JSON.stringify({ operationId: pendingId, house: {
      ...house, archived: archived === 1, criteria: JSON.parse(criterionValues),
    } });
    upload = { syncId: house.syncId, operationId: pendingId, payload };
    await tx.runAsync('INSERT INTO house_outbox (syncId, operationId, payload) VALUES (?, ?, ?)', house.syncId, pendingId, payload);
  }));
  return upload as OutboxEntry | null;
}

const runs = new WeakMap<SQLiteDatabase, Promise<void>>();

export async function syncHouses(db: SQLiteDatabase, url: string, token: string, canContinue = () => true) {
  const run = (runs.get(db) ?? Promise.resolve()).catch(() => undefined).then(() => {
    if (canContinue()) return runSync(db, url, token, canContinue);
  });
  runs.set(db, run);
  try {
    await run;
  } finally {
    if (runs.get(db) === run) runs.delete(db);
  }
}

async function runSync(db: SQLiteDatabase, url: string, token: string, canContinue: () => boolean) {
  const headers = { Authorization: `Bearer ${token}` };
  for (let upload = await nextUpload(db); upload && canContinue(); upload = await nextUpload(db)) {
    const { syncId, operationId, payload } = upload;
    const result = await request(`${url}/api/house-uploads`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: payload,
    }, async (response) => {
      if (response.status === 409) {
        const { server } = await readResponse<{ server: SyncHouse | null }>(response);
        if (server === undefined) throw new TransientSyncError('Incomplete conflict response');
        return { server };
      }
      if (!response.ok) throw new Error('Upload failed');
      const { revision } = await readResponse<{ revision: number }>(response);
      if (!Number.isSafeInteger(revision) || revision < 1) throw new TransientSyncError('Invalid upload acknowledgement');
      return { revision };
    });
    if (result.server !== undefined) {
      await withLocationAccess(db, () => db.runAsync(
        'UPDATE house_outbox SET conflict = ? WHERE syncId = ?', JSON.stringify(result.server), syncId,
      ));
      continue;
    }
    await withLocationAccess(db, () => db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync(`
        UPDATE location_items SET revision = ?, pendingId = CASE WHEN pendingId = ? THEN NULL ELSE pendingId END
        WHERE syncId = ?
      `, result.revision, operationId, syncId);
      await tx.runAsync('DELETE FROM house_outbox WHERE syncId = ?', syncId);
    }));
  }

  if (!canContinue()) return;
  const houses = await request(`${url}/api/houses`, { headers }, (response) => {
    if (!response.ok) throw new Error('Download failed');
    return readResponse<SyncHouse[]>(response);
  });
  await withLocationAccess(db, () => db.withExclusiveTransactionAsync(async (tx) => {
    for (const house of houses) {
      await tx.runAsync(`
        INSERT INTO location_items
          (syncId, listId, longitude, latitude, name, listingUrl, notes, criterionValues, revision, lastPullRevision, archived)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(syncId) DO UPDATE SET listId = excluded.listId, longitude = excluded.longitude,
          latitude = excluded.latitude, name = excluded.name, listingUrl = excluded.listingUrl,
          notes = excluded.notes, criterionValues = excluded.criterionValues, revision = excluded.revision,
          lastPullRevision = excluded.lastPullRevision, archived = excluded.archived
        WHERE location_items.pendingId IS NULL AND excluded.revision > location_items.revision
      `, house.syncId, house.listId, house.longitude, house.latitude, house.name,
      house.listingUrl, house.notes, JSON.stringify(house.criteria), house.revision, house.revision,
      Number(house.archived === true));
    }
  }));
}
