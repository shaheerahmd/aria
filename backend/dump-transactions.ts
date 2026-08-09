import Database from 'better-sqlite3';
import { join } from 'node:path';

const db = new Database(join(import.meta.dirname, 'aria.db'), { readonly: true });

console.log('--- transactions (newest first) ---');
for (const t of db.prepare('SELECT * FROM transactions ORDER BY id DESC').all() as any[]) {
  console.log(
    `#${t.id}  ${t.transaction_date}  ${t.currency} ${t.amount.toFixed(2)}  ` +
      `merchant=${t.merchant ?? '-'}  category=${t.category}  attempt=${t.extraction_attempt}`,
  );
  console.log(`      raw_input: ${t.raw_input}`);
}

console.log('\n--- traces ---');
for (const r of db.prepare('SELECT * FROM traces ORDER BY id').all() as any[]) {
  console.log(
    `#${r.id}  ${r.call_type}  ${r.latency_ms}ms  success=${r.success}  txn=${r.related_transaction_id ?? '-'}`,
  );
}

console.log('\n--- insights ---');
for (const r of db.prepare('SELECT * FROM insights ORDER BY id').all() as any[]) {
  console.log(
    `#${r.id}  period=${r.period ?? '(manual)'}  trace=${r.trace_id}  ` +
      `grounded_in=${r.retrieved_transaction_ids}  ${r.created_at}`,
  );
  console.log(`      ${String(r.insight_text).slice(0, 90)}…`);
}
