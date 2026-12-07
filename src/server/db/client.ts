import 'server-only';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { databasePath, migrationsFolder } from './config';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

// One connection per server process. Kept on globalThis so `next dev` reloads reuse it instead
// of opening a new handle on every edit.
const globalForDb = globalThis as unknown as { prototypeDb?: Db };

/**
 * The prototype's own SQLite database, opened on first use with pending migrations applied.
 *
 * Settings Litestream needs (https://litestream.io/tips/):
 * - WAL mode: Litestream replicates the write-ahead log.
 * - busy_timeout: Litestream briefly locks the database while it checkpoints; writers wait
 *   instead of failing with SQLITE_BUSY.
 * Litestream runs the WAL checkpoints, so the app's automatic checkpointing stays as it is.
 */
export function getDb(): Db {
  if (globalForDb.prototypeDb) return globalForDb.prototypeDb;

  const path = databasePath();
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: migrationsFolder() });
  globalForDb.prototypeDb = db;
  return db;
}

/** Opens the database at server start, so a broken path or migration shows up in the log at once. */
export function reportDatabase(): void {
  try {
    getDb();
    console.info(`[db] SQLite ready at ${databasePath()}`);
  } catch (error) {
    console.error(`[db] could not open SQLite at ${databasePath()}`, error);
  }
}
