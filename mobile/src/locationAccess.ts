import type { SQLiteDatabase } from 'expo-sqlite';

const tails = new WeakMap<SQLiteDatabase, Promise<unknown>>();

// Keep short SQLite operations ordered. Network requests run outside this queue.
export function withLocationAccess<T>(db: SQLiteDatabase, action: () => Promise<T>): Promise<T> {
  const task = (tails.get(db) ?? Promise.resolve()).then(action);
  tails.set(db, task.catch(() => undefined));
  return task;
}
