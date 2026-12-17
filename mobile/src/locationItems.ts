import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { housesList, type CriterionValues, type LocationList } from './locationLists';

export type LocationItem = {
  id: number;
  revision: number;
  archived: boolean;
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
type LocationRow = Omit<LocationItem, 'criteria' | 'archived'> & { criterionValues: string; archived: number };

export async function initializeLocationDatabase(db: SQLiteDatabase) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const row = await tx.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    const version = row?.user_version;
    if (version === 4) return;
    if (version !== 0 && version !== 1 && version !== 2 && version !== 3) throw new Error('Unsupported location database version');

    if (version === 0) await initializeHouses(tx);
    if (version < 2) await tx.execAsync(`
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
    `);
    if (version < 3) await tx.execAsync(`
      ALTER TABLE location_items ADD COLUMN lastPullRevision INTEGER NOT NULL DEFAULT 0;
    `);
    await tx.execAsync(`
      ALTER TABLE location_items ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1));
      PRAGMA user_version = 4;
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

export async function openLocationDatabase(name = 'reflo.db') {
  const db = await openDatabaseAsync(name);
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
    `SELECT id, revision, archived, listId, longitude, latitude, name, listingUrl, notes, criterionValues
     FROM location_items WHERE listId = ? ORDER BY id DESC`, listId,
  );
  return rows.map(({ criterionValues, archived, ...row }) => ({
    ...row, archived: archived === 1, criteria: JSON.parse(criterionValues) as CriterionValues,
  }));
}

export async function saveLocationItem(
  db: SQLiteDatabase,
  list: LocationList,
  coordinates: Coordinates,
  details: LocationItemDetails,
  base?: Pick<LocationItem, 'id' | 'revision'>,
  archived?: boolean,
  movePin = false,
): Promise<LocationItem> {
  if (movePin && (!base || !Number.isFinite(coordinates.longitude) || Math.abs(coordinates.longitude) > 180 ||
      !Number.isFinite(coordinates.latitude) || Math.abs(coordinates.latitude) > 90)) throw new Error('Invalid pin location');
  const { name, listingUrl, notes, criteria } = details;
  const values = JSON.stringify(criteria);
  if (!base) {
    const result = await db.runAsync(
      `INSERT INTO location_items
       (listId, longitude, latitude, name, listingUrl, notes, criterionValues, syncId, pendingId)
       VALUES (?, ?, ?, ?, ?, ?, ?, lower(hex(randomblob(16))), lower(hex(randomblob(16))))`,
      list.id, coordinates.longitude, coordinates.latitude, name, listingUrl, notes, values,
    );
    return { id: result.lastInsertRowId, revision: 0, archived: false, listId: list.id, ...coordinates, ...details };
  }

  // An editor can outlive a pull. Keep its original base after a server update,
  // while letting acknowledgements of our own uploads advance its base.
  const result = await db.getFirstAsync<{ revision: number; archived: number } & Coordinates>(
    `UPDATE location_items SET name = ?, listingUrl = ?, notes = ?, criterionValues = ?,
     archived = coalesce(?, archived), longitude = coalesce(?, longitude), latitude = coalesce(?, latitude),
     revision = CASE WHEN lastPullRevision > ? THEN min(revision, ?) ELSE revision END,
     pendingId = lower(hex(randomblob(16))) WHERE listId = ? AND id = ? AND (? = 0 OR archived = 0)
     RETURNING revision, archived, longitude, latitude`,
    name, listingUrl, notes, values, archived === undefined ? null : Number(archived),
    movePin ? coordinates.longitude : null, movePin ? coordinates.latitude : null,
    base.revision, base.revision, list.id, base.id, Number(movePin),
  );
  if (!result) throw new Error('Location item not found in this list');
  return { id: base.id, revision: result.revision, archived: result.archived === 1, listId: list.id, longitude: result.longitude, latitude: result.latitude, name, listingUrl, notes, criteria };
}
