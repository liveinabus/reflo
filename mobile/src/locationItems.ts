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
    if (version?.user_version === 1) return;
    if (version?.user_version !== 0) throw new Error('Unsupported location database version');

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
    await tx.execAsync('PRAGMA user_version = 1');
  });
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
    'SELECT * FROM location_items WHERE listId = ? ORDER BY id DESC', listId,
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
      'INSERT INTO location_items (listId, longitude, latitude, name, listingUrl, notes, criterionValues) VALUES (?, ?, ?, ?, ?, ?, ?)',
      list.id, coordinates.longitude, coordinates.latitude, name, listingUrl, notes, values,
    );
    return { id: result.lastInsertRowId, listId: list.id, ...coordinates, ...details };
  }

  const result = await db.runAsync(
    'UPDATE location_items SET name = ?, listingUrl = ?, notes = ?, criterionValues = ? WHERE listId = ? AND id = ?',
    name, listingUrl, notes, values, list.id, id,
  );
  if (result.changes !== 1) throw new Error('Location item not found in this list');
  return { id, listId: list.id, ...coordinates, ...details };
}
