// Self-check for fence-stripping, validation, and the retry orchestration.
// No API calls, no framework — the adapter and trace repo are stubbed.
// Run: npm -w aria-backend exec tsx -- test-extraction.ts
import assert from 'node:assert/strict';
import { stripFences, validate } from './src/services/extractionValidation.js';
import { ExtractionService } from './src/services/extractionService.js';
import type { ClaudeAdapter } from './src/llm/claudeAdapter.js';
import type { NewTrace } from './src/repositories/traceRepository.js';
import type { NewTransaction } from './src/repositories/transactionRepository.js';

const good =
  '{"amount":5,"currency":"GBP","merchant":null,"category":"snacks","transaction_date":"2026-08-06"}';

// ---------- fence stripping ----------
assert.equal(stripFences('```json\n' + good + '\n```'), good, 'strips ```json fence');
assert.equal(stripFences('```\n' + good + '\n```'), good, 'strips bare ``` fence');
assert.equal(stripFences(good), good, 'leaves unfenced JSON alone');
assert.equal(stripFences('  ' + good + '  '), good, 'trims surrounding whitespace');

// ---------- validation ----------
assert.equal(validate('```json\n' + good + '\n```').status, 'ok', 'fenced valid JSON passes');
assert.equal(validate(good).status, 'ok', 'unfenced valid JSON passes');
assert.equal(validate('{"error":"no spend described"}').status, 'no_spend', 'error field → no_spend');
assert.equal(validate('{"error":"nothing here"}').status, 'no_spend', 'any error wording → no_spend');
assert.equal(
  validate('{"amount":0,"currency":"GBP","merchant":null,"category":"m","transaction_date":"2026-08-06"}')
    .status,
  'invalid',
  'fabricated amount 0 is rejected',
);

const bad = (json: string, why: string) => assert.equal(validate(json).status, 'invalid', why);
bad('not json at all', 'non-JSON rejected');
bad('[1,2,3]', 'array rejected');
bad('{"amount":"5","currency":"GBP","merchant":null,"category":"x","transaction_date":"2026-08-06"}', 'string amount rejected');
bad('{"amount":5,"currency":"pounds","merchant":null,"category":"x","transaction_date":"2026-08-06"}', 'bad currency rejected');
bad('{"amount":5,"currency":"GBP","merchant":null,"category":"","transaction_date":"2026-08-06"}', 'empty category rejected');
bad('{"amount":5,"currency":"GBP","merchant":null,"category":"x","transaction_date":"06/08/2026"}', 'bad date format rejected');

const invalid = validate('{"amount":-1,"currency":"GB","merchant":null,"category":"x","transaction_date":"x"}');
assert.match((invalid as { error: string }).error, /amount.*currency.*transaction_date/s, 'reports every problem');

// ---------- retry orchestration ----------
const stubAdapter = (replies: string[]): ClaudeAdapter => ({
  async send() {
    return { text: replies.shift() ?? '', latencyMs: 1 };
  },
});

const stubTraces = () => {
  const rows: NewTrace[] = [];
  const links: Array<[number[], number]> = [];
  return {
    rows,
    links,
    insert: (t: NewTrace) => rows.push(t),
    link: (ids: number[], txId: number) => links.push([ids, txId]),
    list: () => rows,
  };
};

const stubTransactions = () => {
  const rows: NewTransaction[] = [];
  return { rows, insert: (t: NewTransaction) => rows.push(t), list: () => rows };
};

const service = (replies: string[]) => {
  const traces = stubTraces();
  const transactions = stubTransactions();
  return {
    traces,
    transactions,
    svc: new ExtractionService(stubAdapter(replies), traces, transactions),
  };
};

// valid first time → no retry, persisted as attempt 1
{
  const { svc, traces, transactions } = service([good]);
  const out = await svc.extract('spent £5 on crisps');
  assert.equal(out.status, 'ok');
  assert.equal(out.attempts, 1, 'no retry when the first response is valid');
  assert.deepEqual(traces.rows.map((r) => r.call_type), ['extract'], 'one extract trace');
  assert.deepEqual(traces.rows.map((r) => r.success), [1]);
  assert.equal(transactions.rows.length, 1, 'ok is persisted');
  assert.equal(transactions.rows[0].extraction_attempt, 1, 'records attempt 1');
  assert.equal(transactions.rows[0].raw_input, 'spent £5 on crisps', 'keeps the original sentence');
  assert.equal(transactions.rows[0].amount, 5);
}

// malformed first, valid on retry → persisted as attempt 2
{
  const { svc, traces, transactions } = service(['sorry, I cannot', good]);
  const out = await svc.extract('spent £5');
  assert.equal(out.status, 'ok', 'retry recovers');
  assert.equal(out.attempts, 2);
  assert.deepEqual(traces.rows.map((r) => r.call_type), ['extract', 'retry'], 'second call logged as retry');
  assert.deepEqual(traces.rows.map((r) => r.success), [0, 1], 'failed attempt logged as success=0');
  assert.match(traces.rows[1].prompt, /previous response was rejected/i, 'retry prompt carries error context');
  assert.equal(transactions.rows[0].extraction_attempt, 2, 'records attempt 2');
  assert.equal(traces.links.length, 1, 'traces linked to the persisted transaction');
  assert.equal(traces.links[0][0].length, 2, 'both attempts link to the record they produced');
}

// malformed twice → explicit failure, nothing persisted (NFR-2)
{
  const { svc, traces, transactions } = service(['nope', 'still nope']);
  const out = await svc.extract('spent £5');
  assert.equal(out.status, 'failed', 'second failure surfaces, never silent');
  assert.equal(out.attempts, 2);
  assert.equal(traces.rows.length, 2, 'exactly two calls — retry does not loop');
  assert.deepEqual(traces.rows.map((r) => r.success), [0, 0]);
  assert.equal(transactions.rows.length, 0, 'failed never touches the transactions table');
}

// fenced-but-valid does NOT consume the retry
{
  const { svc, traces, transactions } = service(['```json\n' + good + '\n```']);
  const out = await svc.extract('spent £5');
  assert.equal(out.attempts, 1, 'fences are stripped, not retried');
  assert.equal(traces.rows.length, 1);
  assert.equal(transactions.rows.length, 1, 'fenced valid JSON still persists');
}

// no_spend is a success, not a failure to retry, and is never persisted
{
  const { svc, traces, transactions } = service(['{"error":"no spend described"}']);
  const out = await svc.extract('coffee with sam');
  assert.equal(out.status, 'no_spend');
  assert.equal(out.attempts, 1, 'no_spend does not trigger a retry');
  assert.deepEqual(traces.rows.map((r) => r.success), [1], 'no_spend logged as success');
  assert.equal(transactions.rows.length, 0, 'no_spend never touches the transactions table');
  assert.equal(traces.links.length, 0, 'nothing to link');
}

console.log('all extraction checks passed');
