import { db } from '../db.js';

export type NewInsight = {
  insight_text: string;
  retrieved_transaction_ids: number[];
  trace_id: number;
  /** Period cache key, or null for a user-typed query. */
  period: string | null;
};

const insertStmt = db.prepare(`
  INSERT INTO insights (insight_text, retrieved_transaction_ids, trace_id, period)
  VALUES (@insight_text, @retrieved_transaction_ids, @trace_id, @period)
`);

const byPeriodStmt = db.prepare(
  `SELECT * FROM insights WHERE period = ? ORDER BY id DESC LIMIT 1`,
);

const listStmt = db.prepare(`SELECT * FROM insights ORDER BY id DESC`);

type Row = {
  id: number;
  insight_text: string;
  retrieved_transaction_ids: string | null;
  trace_id: number;
  period: string | null;
  created_at: string;
};

const hydrate = (r: Row) => ({
  ...r,
  retrieved_transaction_ids: JSON.parse(r.retrieved_transaction_ids ?? '[]') as number[],
});

export const insightRepository = {
  insert(i: NewInsight): number {
    return Number(
      insertStmt.run({
        ...i,
        retrieved_transaction_ids: JSON.stringify(i.retrieved_transaction_ids),
      }).lastInsertRowid,
    );
  },

  /** The cache lookup: one insight per period, so re-opening the view costs nothing. */
  findByPeriod(period: string) {
    const row = byPeriodStmt.get(period) as Row | undefined;
    return row ? hydrate(row) : undefined;
  },

  list() {
    return (listStmt.all() as Row[]).map(hydrate);
  },
};
