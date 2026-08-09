import { db } from '../db.js';

export type NewTransaction = {
  raw_input: string;
  amount: number;
  currency: string;
  merchant: string | null;
  // Nullable: seeded/edited rows can be uncategorised and get flagged for review
  // in the UI. Extraction itself always produces one (see extractionValidation).
  category: string | null;
  transaction_date: string;
  extraction_attempt: number;
  embedding: number[] | null;
};

const insertStmt = db.prepare(`
  INSERT INTO transactions
    (raw_input, amount, currency, merchant, category, transaction_date, extraction_attempt, embedding)
  VALUES
    (@raw_input, @amount, @currency, @merchant, @category, @transaction_date, @extraction_attempt, @embedding)
`);

// embedding is excluded — 384 floats per row is noise in a list view.
const listStmt = db.prepare(`
  SELECT id, raw_input, amount, currency, merchant, category, transaction_date,
         extraction_attempt, created_at
  FROM transactions ORDER BY id DESC
`);

const embeddedStmt = db.prepare(`
  SELECT id, raw_input, amount, currency, merchant, category, transaction_date, embedding
  FROM transactions WHERE embedding IS NOT NULL ORDER BY id DESC
`);

const setEmbeddingStmt = db.prepare(`UPDATE transactions SET embedding = ? WHERE id = ?`);

const setCategoryStmt = db.prepare(`UPDATE transactions SET category = ? WHERE id = ?`);
const deleteStmt = db.prepare(`DELETE FROM transactions WHERE id = ?`);
const getStmt = db.prepare(
  `SELECT id, raw_input, category FROM transactions WHERE id = ?`,
);
const distinctCategoriesStmt = db.prepare(
  `SELECT DISTINCT category FROM transactions WHERE category IS NOT NULL ORDER BY category`,
);

// transaction_date is stored as ISO YYYY-MM-DD, so lexical BETWEEN is date order.
const byDateRangeStmt = db.prepare(`
  SELECT id, raw_input, amount, currency, merchant, category, transaction_date
  FROM transactions WHERE transaction_date BETWEEN ? AND ? ORDER BY transaction_date, id
`);

const categoryTotalsStmt = db.prepare(`
  SELECT category, ROUND(SUM(amount), 2) AS total, COUNT(*) AS count
  FROM transactions WHERE transaction_date BETWEEN ? AND ?
  GROUP BY category ORDER BY total DESC
`);

const embeddingInputStmt = db.prepare(
  `SELECT id, raw_input, category FROM transactions ORDER BY id`,
);

export const transactionRepository = {
  insert(t: NewTransaction): number {
    const row = { ...t, embedding: t.embedding === null ? null : JSON.stringify(t.embedding) };
    return Number(insertStmt.run(row).lastInsertRowid);
  },

  list() {
    return listStmt.all();
  },

  // Rows with their vectors deserialized, for the retrieval scan.
  listWithEmbeddings() {
    return (embeddedStmt.all() as Array<Record<string, unknown>>).map((r) => ({
      id: r.id as number,
      raw_input: r.raw_input as string,
      amount: r.amount as number,
      currency: r.currency as string,
      merchant: r.merchant as string | null,
      category: r.category as string | null,
      transaction_date: r.transaction_date as string,
      embedding: JSON.parse(r.embedding as string) as number[],
    }));
  },

  // Every row's embedding inputs, for a full re-embed when the embedded text
  // format changes (or to backfill rows written before the column existed).
  listForEmbedding() {
    return embeddingInputStmt.all() as Array<{
      id: number;
      raw_input: string;
      category: string | null;
    }>;
  },

  setEmbedding(id: number, embedding: number[]): void {
    setEmbeddingStmt.run(JSON.stringify(embedding), id);
  },

  find(id: number) {
    return getStmt.get(id) as { id: number; raw_input: string; category: string | null } | undefined;
  },

  setCategory(id: number, category: string | null): void {
    setCategoryStmt.run(category, id);
  },

  // traces.related_transaction_id is a real FK and foreign_keys is ON, so the
  // referencing traces must be detached before the row can go. The trace rows
  // themselves are kept — they are the record that the call happened.
  remove: db.transaction((id: number): boolean => {
    db.prepare(`UPDATE traces SET related_transaction_id = NULL WHERE related_transaction_id = ?`).run(
      id,
    );
    return deleteStmt.run(id).changes > 0;
  }),

  distinctCategories(): string[] {
    return (distinctCategoriesStmt.all() as { category: string }[]).map((r) => r.category);
  },

  // Period summaries need every row in the window, which is a date query and not
  // a similarity question — see the note in insightService.
  listByDateRange(from: string, to: string) {
    return byDateRangeStmt.all(from, to) as Array<{
      id: number;
      raw_input: string;
      amount: number;
      currency: string;
      merchant: string | null;
      category: string | null;
      transaction_date: string;
    }>;
  },

  // Precomputed so the model compares real totals instead of estimating them.
  // GROUP BY yields a null group for uncategorised rows — kept, not hidden.
  categoryTotals(from: string, to: string) {
    return categoryTotalsStmt.all(from, to) as Array<{
      category: string | null;
      total: number;
      count: number;
    }>;
  },
};
