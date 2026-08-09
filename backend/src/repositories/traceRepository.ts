import { db } from '../db.js';

export type NewTrace = {
  call_type: 'extract' | 'retry' | 'retrieve' | 'insight';
  prompt: string;
  response: string | null;
  latency_ms: number;
  success: 0 | 1;
  related_transaction_id: number | null;
};

const insertStmt = db.prepare(`
  INSERT INTO traces
    (call_type, prompt, response, latency_ms, success, related_transaction_id)
  VALUES
    (@call_type, @prompt, @response, @latency_ms, @success, @related_transaction_id)
`);

const listStmt = db.prepare(`SELECT * FROM traces ORDER BY id DESC`);

const linkStmt = db.prepare(`UPDATE traces SET related_transaction_id = ? WHERE id = ?`);

export const traceRepository = {
  insert(t: NewTrace): number {
    return Number(insertStmt.run(t).lastInsertRowid);
  },

  // Both attempts of one extraction point at the record they produced
  // (transactions 1 → N traces, per the schema).
  link(traceIds: number[], transactionId: number): void {
    for (const id of traceIds) linkStmt.run(transactionId, id);
  },

  list() {
    return listStmt.all();
  },
};
