import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { housesList, type CriterionValues, type LocationList } from './locationLists';

export type LocationItem = {
  id: number;
  listId: string;
  longitude: number;
  latitude: number;
  name: string;
  listingUrl: string | null;
  notes: string;
  criteria: CriterionValues;
};

export type LocationItemDetails = Pick<LocationItem, 'name' | 'listingUrl' | 'notes' | 'criteria'>;
type Coordinates = Pick<LocationItem, 'longitude' | 'latitude'>;
type LocationRow = Omit<LocationItem, 'criteria'> & { criterionValues: string };

export async function initializeLocationDatabase(db: SQLiteDatabase) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const version = await tx.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (version?.user_version === 2) return;
    if (version?.user_version !== 0 && version?.user_version !== 1) {
      throw new Error('Unsupported location database version');
    }

    if (version.user_version === 0) await initializeHouses(tx);
    await tx.execAsync(`
      ALTER TABLE location_items ADD COLUMN syncId TEXT;
      ALTER TABLE location_items ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE location_items ADD COLUMN pendingId TEXT;
      UPDATE location_items SET syncId = lower(hex(randomblob(16))), pendingId = lower(hex(randomblob(16)));
      CREATE UNIQUE INDEX location_items_by_sync_id ON location_items(syncId);
      CREATE TABLE house_outbox (
        syncId TEXT PRIMARY KEY NOT NULL,
        operationId TEXT NOT NULL,
        payload TEXT NOT NULL,
        conflict TEXT
      );
      PRAGMA user_version = 2;
    `);
  });
}

async function initializeHouses(tx: SQLiteDatabase) {
  await tx.execAsync(`
    CREATE TABLE location_items (
      id INTEGER PRIMARY KEY,
      listId TEXT NOT NULL,
      longitude REAL NOT NULL,
      latitude REAL NOT NULL,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      listingUrl TEXT,
      notes TEXT NOT NULL DEFAULT '',
      criterionValues TEXT NOT NULL CHECK (json_valid(criterionValues))
    );
    CREATE INDEX location_items_by_list ON location_items (listId, id);
  `);

  const legacy = await tx.getFirstAsync(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'houses'",
  );
  if (legacy) {
    await tx.runAsync(`
      INSERT INTO location_items (id, listId, longitude, latitude, name, listingUrl, notes, criterionValues)
      SELECT id, ?, longitude, latitude, name, listingUrl, notes, json_object('accessScore', accessScore)
      FROM houses
    `, housesList.id);
    await tx.execAsync('DROP TABLE houses');
  }
}

export async function openLocationDatabase() {
  const db = await openDatabaseAsync('reflo.db');
  try {
    await db.execAsync('PRAGMA journal_mode = WAL');
    await initializeLocationDatabase(db);
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

export async function listLocationItems(db: SQLiteDatabase, listId: string): Promise<LocationItem[]> {
  const rows = await db.getAllAsync<LocationRow>(
    `SELECT id, listId, longitude, latitude, name, listingUrl, notes, criterionValues
     FROM location_items WHERE listId = ? ORDER BY id DESC`, listId,
  );
  return rows.map(({ criterionValues, ...row }) => ({
    ...row, criteria: JSON.parse(criterionValues) as CriterionValues,
  }));
}

export async function saveLocationItem(
  db: SQLiteDatabase,
  list: LocationList,
  coordinates: Coordinates,
  details: LocationItemDetails,
  id?: number,
): Promise<LocationItem> {
  const { name, listingUrl, notes, criteria } = details;
  const values = JSON.stringify(criteria);
  if (id === undefined) {
    const result = await db.runAsync(
      `INSERT INTO location_items
       (listId, longitude, latitude, name, listingUrl, notes, criterionValues, syncId, pendingId)
       VALUES (?, ?, ?, ?, ?, ?, ?, lower(hex(randomblob(16))), lower(hex(randomblob(16))))`,
      list.id, coordinates.longitude, coordinates.latitude, name, listingUrl, notes, values,
    );
    return { id: result.lastInsertRowId, listId: list.id, ...coordinates, ...details };
  }

  const result = await db.runAsync(
    `UPDATE location_items SET name = ?, listingUrl = ?, notes = ?, criterionValues = ?,
     pendingId = lower(hex(randomblob(16))) WHERE listId = ? AND id = ?`,
    name, listingUrl, notes, values, list.id, id,
  );
  if (result.changes !== 1) throw new Error('Location item not found in this list');
  return { id, listId: list.id, ...coordinates, ...details };
}
