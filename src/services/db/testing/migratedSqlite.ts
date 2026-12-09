/**
 * Test-only: a REAL in-memory SQLite database (Node's built-in `node:sqlite`)
 * with the app's migrations applied exactly as `runMigrations` applies them:
 * the same generated SQL strings, split by the same `splitMigrationStatements`.
 *
 * The device driver is native and cannot run under Jest; this is the only way
 * to exercise SQL-level behaviour (data moves, triggers) in a test.
 *
 * Foreign keys are OFF, as on the device: expo-sqlite never runs
 * `PRAGMA foreign_keys = ON` and builds SQLite without
 * `SQLITE_DEFAULT_FOREIGN_KEYS` (see its android/build.gradle), whereas
 * `node:sqlite` turns them on by default.
 *
 * Never imported by production code.
 */

import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { drizzle } from 'drizzle-orm/sqlite-proxy';

import type { AppDatabase } from '../client';
import migrations from '../migrations/migrations';
import { splitMigrationStatements } from '../migrationPlan';
import * as schema from '../schema';

/** Applies every journal migration whose `idx` lies in `[fromIdx, toIdx]`, in order. */
export function applyMigrations(db: DatabaseSync, fromIdx: number, toIdx: number): void {
  const entries = [...migrations.journal.entries].sort((a, b) => a.idx - b.idx);
  for (const entry of entries) {
    if (entry.idx < fromIdx || entry.idx > toIdx) {
      continue;
    }
    const key = `m${entry.idx.toString().padStart(4, '0')}`;
    const sql = migrations.migrations[key];
    if (sql === undefined) {
      throw new Error(`applyMigrations: missing SQL for "${entry.tag}"`);
    }
    for (const statement of splitMigrationStatements(sql)) {
      db.exec(statement);
    }
  }
}

/** Opens an in-memory database migrated up to and including `toIdx` (default: every migration). */
export function openMigratedDatabase(toIdx: number = Number.MAX_SAFE_INTEGER): DatabaseSync {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
  applyMigrations(db, 0, toIdx);
  return db;
}

/** SQLite has no boolean: Drizzle hands booleans to the proxy, the device driver stores them as 0/1. */
function toSqliteParam(value: unknown): SQLInputValue {
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  return value as SQLInputValue;
}

/**
 * The app's Drizzle query builder running against `db`, through the
 * `sqlite-proxy` driver. Adapters under test receive it as their `AppDatabase`:
 * their real SQL runs on a real engine, triggers included.
 */
export function drizzleOver(db: DatabaseSync): AppDatabase {
  const proxy = drizzle(
    async (sqlText: string, params: unknown[], method: 'run' | 'all' | 'values' | 'get') => {
      const statement = db.prepare(sqlText);
      const args = params.map(toSqliteParam);
      if (method === 'run') {
        statement.run(...args);
        return { rows: [] };
      }
      statement.setReturnArrays(true);
      if (method === 'get') {
        return { rows: (statement.get(...args) ?? undefined) as unknown as unknown[] };
      }
      return { rows: statement.all(...args) as unknown as unknown[] };
    },
    { schema },
  );
  return proxy as unknown as AppDatabase;
}
