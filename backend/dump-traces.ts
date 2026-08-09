import Database from 'better-sqlite3';
import { join } from 'node:path';

const db = new Database(join(import.meta.dirname, 'aria.db'), { readonly: true });
const rows = db.prepare('SELECT * FROM traces ORDER BY id').all() as any[];

for (const r of rows) {
  console.log('='.repeat(62));
  console.log(
    `id=${r.id}  call_type=${r.call_type}  latency_ms=${r.latency_ms}  success=${r.success}  related_transaction_id=${r.related_transaction_id}  created_at=${r.created_at}`,
  );
  console.log('--- prompt, last line ---');
  console.log(String(r.prompt).split('\n').at(-1));
  console.log('--- response, verbatim ---');
  console.log(JSON.stringify(r.response));
}
console.log('='.repeat(62));
console.log(`transactions rows: ${(db.prepare('SELECT COUNT(*) c FROM transactions').get() as any).c}`);
