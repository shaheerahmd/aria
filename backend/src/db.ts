import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const db = new Database(join(import.meta.dirname, '..', 'aria.db'));

db.pragma('foreign_keys = ON');
db.exec(readFileSync(join(import.meta.dirname, 'schema.sql'), 'utf8'));

// Two columns the Database Design doc doesn't have, both required by features
// added after it was written. SQLite has no ADD COLUMN IF NOT EXISTS and
// migration tooling is out of scope, so this is the idempotent hand-rolled
// version.
// ponytail: additive columns only, no ordering and no down-path. Switch to a
// migration tool the moment a change needs either.
function addColumnIfMissing(table: string, column: string, type: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

addColumnIfMissing('transactions', 'embedding', 'TEXT'); // 384-float vector, JSON
addColumnIfMissing('insights', 'period', 'TEXT'); // 'week:2026-W32' etc; NULL for manual queries
