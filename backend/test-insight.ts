// Tests for insight generation, period boundaries, budget arithmetic and anomaly
// detection. Claude, retrieval, and every repository are stubbed — the
// empty-retrieval path must be provable on demand, not waited for by luck.
// Run: npm -w aria-backend exec tsx -- test-insight.ts
import assert from 'node:assert/strict';
import { detectAnomalies } from './src/insights/anomalies.js';
import { currentPeriod, isoWeek } from './src/insights/period.js';
import { computeProfileFacts, formatProfileFacts, monthsUntil } from './src/insights/profileFacts.js';
import { classifyQuery } from './src/insights/queryClassifier.js';
import { InsightService } from './src/services/insightService.js';
import type {
  CategoryTotal,
  GroundingTransaction,
  InsightStore,
  PeriodTransactionSource,
  ProfileSource,
  TraceWriter,
} from './src/services/insightService.js';
import type { ClaudeAdapter } from './src/llm/claudeAdapter.js';
import type { NewInsight } from './src/repositories/insightRepository.js';
import type { FinancialProfile } from './src/repositories/profileRepository.js';
import type { NewTrace } from './src/repositories/traceRepository.js';
import type { RetrievalService, RetrievedTransaction } from './src/retrieval/retrievalService.js';

// ---------------- period boundaries ----------------

// 2026-08-06 is a Thursday, in ISO week 32.
assert.deepEqual(isoWeek(new Date(2026, 7, 6)), { year: 2026, week: 32 }, 'Thursday -> W32');
assert.deepEqual(isoWeek(new Date(2026, 7, 3)), { year: 2026, week: 32 }, 'Monday -> W32');
assert.deepEqual(isoWeek(new Date(2026, 7, 9)), { year: 2026, week: 32 }, 'Sunday -> W32');
assert.deepEqual(isoWeek(new Date(2026, 7, 10)), { year: 2026, week: 33 }, 'next Monday -> W33');

{
  const day = currentPeriod('day', new Date(2026, 7, 6));
  assert.equal(day.id, 'day:2026-08-06');
  assert.equal(day.from, '2026-08-06');
  assert.equal(day.to, '2026-08-06');
  assert.equal(day.previousFrom, '2026-08-05', 'previous day');
}

{
  const week = currentPeriod('week', new Date(2026, 7, 6)); // Thursday
  assert.equal(week.id, 'week:2026-W32');
  assert.equal(week.from, '2026-08-03', 'week starts Monday');
  assert.equal(week.to, '2026-08-09', 'week ends Sunday');
  assert.equal(week.previousFrom, '2026-07-27', 'previous Monday');
  assert.equal(week.previousTo, '2026-08-02', 'previous Sunday');
}

{
  // Sunday must belong to the week that started the preceding Monday.
  const week = currentPeriod('week', new Date(2026, 7, 9));
  assert.equal(week.from, '2026-08-03');
  assert.equal(week.to, '2026-08-09');
}

{
  const month = currentPeriod('month', new Date(2026, 7, 6));
  assert.equal(month.id, 'month:2026-08');
  assert.equal(month.from, '2026-08-01');
  assert.equal(month.to, '2026-08-31', 'August has 31 days');
  assert.equal(month.previousFrom, '2026-07-01');
  assert.equal(month.previousTo, '2026-07-31');
}

{
  assert.equal(currentPeriod('month', new Date(2026, 1, 15)).to, '2026-02-28', 'Feb 2026, non-leap');
  assert.equal(currentPeriod('month', new Date(2024, 1, 15)).to, '2024-02-29', 'Feb 2024, leap');
  const jan = currentPeriod('month', new Date(2026, 0, 10));
  assert.equal(jan.previousFrom, '2025-12-01', 'January compares to December of the prior year');
  assert.equal(jan.previousTo, '2025-12-31');
  assert.equal(
    currentPeriod('day', new Date(2026, 0, 1)).previousFrom,
    '2025-12-31',
    'Jan 1 previous day crosses the year',
  );
}

// ---------------- debt deadline arithmetic ----------------

assert.equal(monthsUntil('2026-08-07', '2027-02-01'), 5, 'Aug 7 -> Feb 1 is 5 whole months');
assert.equal(monthsUntil('2026-08-01', '2027-02-01'), 6, 'Aug 1 -> Feb 1 is 6');
assert.equal(monthsUntil('2027-02-01', '2027-02-01'), 0, 'same date is 0');
assert.equal(monthsUntil('2027-06-01', '2027-02-01'), 0, 'a passed deadline floors at 0, never negative');

// ---------------- budget facts ----------------

const PROFILE: FinancialProfile = {
  monthly_budget_ceiling: 500,
  category_budgets: { travel: 100, groceries: 250, takeaway: 125, fitness: 20, subscriptions: 100 },
  fixed_monthly_obligations: { rent: 600 },
  debts: [
    { label: 'Personal loan', amount: 3000, target_date: null },
    { label: 'Back-rent 2025', amount: 4000, target_date: '2027-02-01' },
  ],
  receivables: [{ label: 'Owed by friends', amount: 248 }],
  savings_balance: 1800,
};

{
  const period = currentPeriod('month', new Date(2026, 7, 7));
  const spend: CategoryTotal[] = [
    { category: 'rent', total: 600, count: 1 },
    { category: 'takeaway', total: 170, count: 9 },
    { category: 'groceries', total: 120, count: 8 },
    { category: 'coffee', total: 30, count: 9 },
    { category: null, total: 6.5, count: 1 },
  ];
  const f = computeProfileFacts(PROFILE, period, spend, '2026-08-07');

  // Rent is excluded because the ceiling excludes fixed obligations.
  assert.equal(f.spendAgainstCeiling, 326.5, 'ceiling spend excludes rent, includes uncategorised');
  assert.equal(f.ceilingPercentUsed, 65);
  assert.equal(f.ceilingExceeded, false);
  assert.equal(f.ceilingRemaining, 173.5);
  assert.deepEqual(f.excludedFromCeiling, [{ category: 'rent', total: 600 }]);

  assert.equal(f.daysTotal, 31, 'August');
  assert.equal(f.daysElapsed, 7);
  assert.equal(f.daysRemaining, 24);

  const takeaway = f.budgetLines.find((b) => b.category === 'takeaway')!;
  assert.equal(takeaway.spent, 170);
  assert.equal(takeaway.percentUsed, 136);
  assert.equal(takeaway.overBy, 45, 'over the 125 budget by 45');

  const fitness = f.budgetLines.find((b) => b.category === 'fitness')!;
  assert.equal(fitness.spent, 0, 'a budget with no spend reports 0, not undefined');
  assert.equal(fitness.overBy, null);

  assert.deepEqual(f.unbudgetedSpend, [{ category: 'coffee', total: 30 }], 'coffee has no budget');

  const backRent = f.debtPlans.find((d) => d.label === 'Back-rent 2025')!;
  assert.equal(backRent.monthsRemaining, 5);
  assert.equal(backRent.perMonthNeeded, 800, '4000 over 5 months');
  assert.deepEqual(f.debtsWithoutTarget, [{ label: 'Personal loan', amount: 3000 }]);

  assert.equal(f.receivablesTotal, 248);
  assert.equal(f.savingsBalance, 1800);
}

{
  // The ceiling being exceeded must be stated as exceeded, not as "near target".
  const period = currentPeriod('month', new Date(2026, 6, 31));
  const f = computeProfileFacts(
    PROFILE,
    period,
    [
      { category: 'rent', total: 600, count: 1 },
      { category: 'takeaway', total: 810, count: 40 },
    ],
    '2026-07-31',
  );
  assert.equal(f.ceilingExceeded, true);
  assert.equal(f.spendAgainstCeiling, 810);
  assert.equal(f.ceilingPercentUsed, 162);
  assert.ok(f.ceilingRemaining < 0);

  const text = formatProfileFacts(f);
  assert.match(text, /CEILING HAS BEEN EXCEEDED/, 'exceeded is stated explicitly');
  assert.match(text, /entered manually by the user/, 'savings is flagged as manual');
  assert.match(text, /no bank or savings-account connection/, 'prompt cannot imply detection');
  // asOf 2026-07-31 leaves 6 whole months to 2027-02-01, so 4000/6.
  assert.match(text, /666\.67 per month needed/, 'debt pacing is precomputed, not estimated');
}

// ---------------- anomaly detection ----------------

const arow = (id: number, over: Partial<GroundingTransaction> = {}) => ({
  id,
  amount: 10,
  currency: 'GBP',
  merchant: null,
  category: 'takeaway' as string | null,
  transaction_date: '2026-08-06',
  ...over,
});

{
  const flags = detectAnomalies([
    arow(8, { amount: 60000, category: 'education' }),
    arow(9, { amount: 60000, category: 'education' }),
  ]);
  assert.equal(flags.length, 1, 'one duplicate flag');
  assert.match(flags[0], /#8 and #9/, 'names both rows');
  assert.match(flags[0], /60000\.00/);
}

{
  const flags = detectAnomalies([arow(1), arow(2, { category: null }), arow(3, { category: null })]);
  assert.ok(
    flags.some((f) => /2 transactions \(#2, #3\) have no category/.test(f)),
    'uncategorised rows are flagged as missing from totals',
  );
}

{
  // A far-above-median charge is surfaced; needs >= 8 rows to have a stable median.
  const rows = [...Array(9)].map((_, i) => arow(i + 1, { amount: 10 }));
  rows.push(arow(99, { amount: 900, transaction_date: '2026-08-05' }));
  const flags = detectAnomalies(rows);
  assert.ok(flags.some((f) => /#99 at GBP 900\.00 is far above/.test(f)), 'outlier flagged');
}

assert.deepEqual(detectAnomalies([]), [], 'no rows, no flags');
assert.deepEqual(
  detectAnomalies([arow(1), arow(2, { amount: 12 })]),
  [],
  'ordinary rows produce no flags',
);

// ---------------- stubs ----------------

const txn = (id: number, over: Partial<GroundingTransaction> = {}): GroundingTransaction => ({
  id,
  raw_input: `transaction ${id}`,
  amount: 10,
  currency: 'GBP',
  merchant: null,
  category: 'takeaway',
  transaction_date: '2026-08-06',
  ...over,
});

const stubClaude = (reply: string, calls: string[] = []): ClaudeAdapter => ({
  async send(prompt: string) {
    calls.push(prompt);
    return { text: reply, latencyMs: 5 };
  },
});

const throwingClaude = (): ClaudeAdapter => ({
  async send() {
    throw new Error('api exploded');
  },
});

const stubTraces = () => {
  const rows: NewTrace[] = [];
  return { rows, insert: (t: NewTrace) => rows.push(t) } satisfies TraceWriter & { rows: NewTrace[] };
};

const stubInsights = (seed: ReturnType<InsightStore['findByPeriod']> = undefined) => {
  const rows: NewInsight[] = [];
  return {
    rows,
    insert: (i: NewInsight) => rows.push(i),
    findByPeriod: () => seed,
  } satisfies InsightStore & { rows: NewInsight[] };
};

const stubRetrieval = (rows: GroundingTransaction[]): RetrievalService => ({
  async retrieve(_query, limit = 5) {
    return rows
      .slice(0, limit)
      .map((r, i) => ({ ...r, similarity: 0.9 - i * 0.1 })) as RetrievedTransaction[];
  },
});

// The `from` values the service uses for the PREVIOUS window in these fixtures:
// month Aug -> 07-01, week of Aug 6 -> 07-27, day Aug 6 -> 08-05.
const PREV_STARTS = new Set(['2026-07-01', '2026-07-27', '2026-08-05']);

const stubPeriodSource = (
  rows: GroundingTransaction[],
  totals: CategoryTotal[] = [],
  prevTotals: CategoryTotal[] = [],
  prevRows: GroundingTransaction[] = [],
): PeriodTransactionSource => ({
  listByDateRange: (from: string) => (PREV_STARTS.has(from) ? prevRows : rows),
  categoryTotals: (from: string) => (PREV_STARTS.has(from) ? prevTotals : totals),
});

const stubProfile = (): ProfileSource => ({ get: () => PROFILE });

// ---------------- empty retrieval: the honesty path ----------------

{
  const claudeCalls: string[] = [];
  const traces = stubTraces();
  const insights = stubInsights();
  const svc = new InsightService(
    stubClaude('should never be used', claudeCalls),
    traces,
    insights,
    stubRetrieval([]), // nothing matches
    stubPeriodSource([]),
    stubProfile(),
  );

  const out = await svc.answer('how much am I spending on yachts');
  assert.equal(out.status, 'no_data', 'empty retrieval -> no_data');
  assert.match(
    (out as { message: string }).message,
    /don't have any transactions matching/i,
    'says so honestly',
  );
  assert.equal(claudeCalls.length, 0, 'Claude is never called with zero grounding');
  assert.equal(traces.rows.length, 0, 'no LLM call means no trace row');
  assert.equal(insights.rows.length, 0, 'nothing persisted');
}

{
  // Same principle for a period with no transactions.
  const claudeCalls: string[] = [];
  const svc = new InsightService(
    stubClaude('unused', claudeCalls),
    stubTraces(),
    stubInsights(),
    stubRetrieval([txn(1)]),
    stubPeriodSource([]),
    stubProfile(),
  );
  const out = await svc.forPeriod('day', new Date(2026, 7, 6));
  assert.equal(out.status, 'no_data', 'empty period -> no_data');
  assert.match((out as { message: string }).message, /nothing logged for this day/i);
  assert.equal(claudeCalls.length, 0, 'no call for an empty period');
}

// ---------------- successful manual query ----------------

{
  const claudeCalls: string[] = [];
  const traces = stubTraces();
  const insights = stubInsights();
  const svc = new InsightService(
    stubClaude('You spent GBP 20.00 on takeaways across 2 transactions.', claudeCalls),
    traces,
    insights,
    stubRetrieval([txn(7), txn(8)]),
    stubPeriodSource([]),
    stubProfile(),
  );

  const out = await svc.answer('takeaways');
  assert.equal(out.status, 'ok');
  assert.ok(out.status === 'ok' && out.insight.startsWith('You spent'), 'returns the text');
  assert.deepEqual(out.status === 'ok' ? out.groundedIn.map((r) => r.id) : [], [7, 8]);

  assert.deepEqual(traces.rows.map((r) => r.call_type), ['insight'], "traced as call_type='insight'");
  assert.equal(traces.rows[0].success, 1);
  assert.equal(traces.rows[0].latency_ms, 5, 'latency recorded');
  assert.ok(traces.rows[0].prompt.includes('id=7'), 'prompt carries the grounding rows');

  assert.equal(insights.rows.length, 1, 'persisted to insights');
  assert.deepEqual(insights.rows[0].retrieved_transaction_ids, [7, 8], 'exact grounding ids stored');
  assert.equal(insights.rows[0].period, null, 'manual queries have no period');
  assert.ok(!claudeCalls[0].includes('similarity'), 'similarity does not leak into the prompt');
}

// ---------------- period insight: generation, facts, caching ----------------

{
  const claudeCalls: string[] = [];
  const traces = stubTraces();
  const insights = stubInsights();
  const svc = new InsightService(
    stubClaude('Takeaway spending is GBP 20.00 this month.', claudeCalls),
    traces,
    insights,
    stubRetrieval([]),
    stubPeriodSource(
      [txn(7), txn(8)],
      [{ category: 'takeaway', total: 170, count: 2 }],
      [{ category: 'takeaway', total: 90, count: 1 }],
    ),
    stubProfile(),
  );

  const out = await svc.forPeriod('month', new Date(2026, 7, 7));
  assert.equal(out.status, 'ok');
  assert.equal(out.status === 'ok' && out.cached, false, 'first call generates');
  assert.equal(insights.rows[0].period, 'month:2026-08', 'stored under the period cache key');

  const prompt = claudeCalls[0];
  assert.match(prompt, /Monthly budget ceiling: 500\.00/, 'ceiling is supplied');
  assert.match(prompt, /HARD ceiling/, 'ceiling is described as hard');
  assert.match(prompt, /136%/, 'per-category percentage is precomputed');
  assert.match(prompt, /OVER by 45\.00/, 'over-budget amount is precomputed');
  assert.match(prompt, /24 days remaining/, 'days remaining is precomputed');
  assert.match(prompt, /800\.00 per month needed/, 'debt pacing is precomputed');
  assert.match(prompt, /never recompute or estimate/, 'model is told not to derive figures');
  assert.match(prompt, /Never characterise the person/, 'tone constraint present');

  // Stats are computed alongside, for the UI to lay out rather than parse from prose.
  const stats = out.status === 'ok' ? out.stats : undefined;
  assert.ok(stats, 'stats returned');
  assert.equal(stats!.daysRemaining, 24);
  assert.equal(stats!.facts?.ceilingExceeded, false);
  assert.equal(stats!.facts?.budgetLines.find((b) => b.category === 'takeaway')?.overBy, 45);
}

{
  // Weekly and daily views must NOT carry the monthly ceiling: a week measured
  // against a monthly budget reads as alarming when it isn't.
  const claudeCalls: string[] = [];
  const svc = new InsightService(
    stubClaude('This week you spent GBP 20.00.', claudeCalls),
    stubTraces(),
    stubInsights(),
    stubRetrieval([]),
    stubPeriodSource([txn(7), txn(8)]),
    stubProfile(),
  );
  const out = await svc.forPeriod('week', new Date(2026, 7, 6));
  assert.equal(out.status, 'ok');
  assert.ok(!/Monthly budget ceiling/.test(claudeCalls[0]), 'no ceiling in the weekly prompt');
  assert.equal(out.status === 'ok' ? out.stats?.facts : undefined, null, 'no facts for a week');
}

{
  // A cached period returns without calling Claude, but still recomputes stats
  // and anomalies so nothing derived goes stale.
  const claudeCalls: string[] = [];
  const svc = new InsightService(
    stubClaude('fresh generation', claudeCalls),
    stubTraces(),
    stubInsights({
      id: 42,
      insight_text: 'cached insight text',
      trace_id: 11,
      retrieved_transaction_ids: [7],
    }),
    stubRetrieval([]),
    stubPeriodSource([txn(7), txn(8, { category: null })]),
    stubProfile(),
  );

  const out = await svc.forPeriod('week', new Date(2026, 7, 6));
  assert.equal(out.status, 'ok');
  assert.equal(out.status === 'ok' && out.cached, true, 'served from cache');
  assert.equal(out.status === 'ok' ? out.insight : '', 'cached insight text');
  assert.equal(out.status === 'ok' ? out.insightId : 0, 42);
  assert.deepEqual(out.status === 'ok' ? out.groundedIn.map((r) => r.id) : [], [7]);
  assert.equal(claudeCalls.length, 0, 'no API spend on a cache hit');
  assert.ok(out.status === 'ok' && out.stats !== undefined, 'stats recomputed on a cache hit');
  assert.ok(
    out.status === 'ok' && out.anomalies!.some((a) => /no category/.test(a)),
    'anomalies recomputed on a cache hit',
  );
}

// ---------------- failure paths ----------------

{
  const traces = stubTraces();
  const insights = stubInsights();
  const svc = new InsightService(
    throwingClaude(),
    traces,
    insights,
    stubRetrieval([txn(1)]),
    stubPeriodSource([]),
    stubProfile(),
  );
  await assert.rejects(() => svc.answer('takeaways'), /api exploded/, 'error surfaces to the caller');
  assert.equal(traces.rows.length, 1, 'failed call is traced');
  assert.equal(traces.rows[0].success, 0);
  assert.equal(traces.rows[0].call_type, 'insight');
  assert.equal(insights.rows.length, 0, 'nothing persisted on failure');
}

{
  const insights = stubInsights();
  const traces = stubTraces();
  const svc = new InsightService(
    stubClaude('   '),
    traces,
    insights,
    stubRetrieval([txn(1)]),
    stubPeriodSource([]),
    stubProfile(),
  );
  const out = await svc.answer('takeaways');
  assert.equal(out.status, 'no_data', 'blank response is not an insight');
  assert.equal(traces.rows[0].success, 0, 'traced as a failure');
  assert.equal(insights.rows.length, 0, 'not persisted');
}

// ---------------- query classification ----------------

for (const q of [
  'am I spending more on transport or on swimming?',
  'how much have I spent on coffee total',
  'compare my food and transport spending',
  'transport vs swimming',
  'what is the difference between my coffee and takeaway spending',
  'how much did I spend on groceries',
  'what is my biggest spending category',
  'coffee and takeaway combined',
]) {
  assert.equal(classifyQuery(q), 'aggregate', `should be aggregate: "${q}"`);
}

for (const q of [
  "how's my spending on takeaways",
  'tell me about my coffee habit',
  'anything unusual about my swimming spending',
  'what are my takeaway habits like',
]) {
  assert.equal(classifyQuery(q), 'open_ended', `should be open_ended: "${q}"`);
}

// ---------------- regression: the transport-vs-swimming bug ----------------
// Live, ARIA answered "swimming £12.40 > transport £7.00" because the £14.50
// Uber row fell outside retrieval's top 6. True totals: transport £21.50 >
// swimming £12.40 — the omission inverted the conclusion. This fixture
// reproduces that exact shape: transport has more rows than top-k returns, and
// the correct answer depends on the row that gets cut.
{
  const transport = [
    txn(2, { amount: 4.2, category: 'transport', merchant: 'TfL' }),
    txn(13, { amount: 2.8, category: 'transport', merchant: 'TfL' }),
    txn(14, { amount: 14.5, category: 'transport', merchant: 'Uber' }), // the row top-k drops
  ];
  const swimming = [
    txn(10, { amount: 6.0, category: 'swimming', merchant: 'Better UK' }),
    txn(6, { amount: 6.4, category: 'swimming' }),
  ];
  const distractors = [
    txn(21, { amount: 32.0, category: 'fitness', merchant: 'PureGym' }),
    txn(5, { amount: 10.0, category: 'food' }),
  ];
  const everything = [...transport, ...swimming, ...distractors];

  const completeTotals: CategoryTotal[] = [
    { category: 'fitness', total: 32.0, count: 1 },
    { category: 'transport', total: 21.5, count: 3 },
    { category: 'swimming', total: 12.4, count: 2 },
    { category: 'food', total: 10.0, count: 1 },
  ];

  let retrievalCalls = 0;
  const buggyRetrieval: RetrievalService = {
    async retrieve() {
      retrievalCalls++;
      return [
        swimming[0],
        swimming[1],
        transport[0],
        transport[1],
        distractors[0],
        distractors[1],
      ].map((r, i) => ({ ...r, similarity: 0.9 - i * 0.05 })) as RetrievedTransaction[];
    },
  };

  const claudeCalls: string[] = [];
  const traces = stubTraces();
  const insights = stubInsights();
  const svc = new InsightService(
    stubClaude('Transport is higher at GBP 21.50 versus GBP 12.40 on swimming.', claudeCalls),
    traces,
    insights,
    buggyRetrieval,
    { listByDateRange: () => everything, categoryTotals: () => completeTotals },
    stubProfile(),
  );

  const out = await svc.answer('am I spending more on transport or on swimming?');
  assert.equal(out.status, 'ok');
  assert.equal(retrievalCalls, 0, 'comparison query must not use semantic top-k');

  const prompt = claudeCalls[0];
  assert.ok(/transport: 21\.50/.test(prompt), 'prompt carries the COMPLETE transport total');
  assert.ok(/swimming: 12\.40/.test(prompt), 'prompt carries the complete swimming total');
  assert.ok(
    /across 3 transaction\(s\)/.test(prompt),
    'prompt states transport has 3 rows, so a 2-row view cannot look complete',
  );
  assert.ok(!/transport: 7\.00/.test(prompt), 'the partial 7.00 total never reaches the model');
  assert.ok(
    /COMPLETE for the user's whole history/.test(prompt),
    'model is told the totals are complete',
  );
  assert.ok(
    out.status === 'ok' && out.groundedIn.some((r) => r.id === 14),
    'the row top-k dropped is part of the grounding',
  );
  assert.deepEqual(
    insights.rows[0].retrieved_transaction_ids.slice().sort((a, b) => a - b),
    [2, 5, 6, 10, 13, 14, 21],
    'every row that informed the totals is recorded as grounding',
  );
}

// Open-ended queries must still use retrieval — the fix must not swallow them.
{
  let retrievalCalls = 0;
  const countingRetrieval: RetrievalService = {
    async retrieve() {
      retrievalCalls++;
      return [{ ...txn(7), similarity: 0.8 }] as RetrievedTransaction[];
    },
  };
  const svc = new InsightService(
    stubClaude('Your takeaway spending looks steady.'),
    stubTraces(),
    stubInsights(),
    countingRetrieval,
    stubPeriodSource([txn(7)]),
    stubProfile(),
  );

  const out = await svc.answer("how's my spending on takeaways");
  assert.equal(out.status, 'ok');
  assert.equal(retrievalCalls, 1, 'open-ended queries still go through RetrievalService');
}

{
  const claudeCalls: string[] = [];
  const svc = new InsightService(
    stubClaude('unused', claudeCalls),
    stubTraces(),
    stubInsights(),
    stubRetrieval([txn(1)]),
    { listByDateRange: () => [], categoryTotals: () => [] },
    stubProfile(),
  );
  const out = await svc.answer('how much have I spent in total');
  assert.equal(out.status, 'no_data', 'empty corpus -> no_data on the aggregate path too');
  assert.equal(claudeCalls.length, 0, 'no call with nothing to ground on');
}

console.log('all insight checks passed');
