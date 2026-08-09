import { db } from '../db.js';

// Child-to-parent order matters: insights reference traces, traces reference
// transactions, and foreign_keys is ON — deleting transactions first would fail.
// Wrapped in a transaction so a partial wipe can't leave orphaned rows.
const clearAll = db.transaction(() => {
  db.prepare('DELETE FROM insights').run();
  db.prepare('DELETE FROM traces').run();
  db.prepare('DELETE FROM transactions').run();
  // Restart ids at 1 — this exists to produce a clean demo state, and #1 reads
  // better than #47 when the table is visibly empty.
  db.prepare(
    `DELETE FROM sqlite_sequence WHERE name IN ('transactions', 'traces', 'insights')`,
  ).run();
});

export const historyRepository = {
  clearAll(): void {
    clearAll();
  },
};
