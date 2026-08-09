import type { ClaudeAdapter } from '../llm/claudeAdapter.js';
import { currentPeriod, localIsoDate, type Period, type PeriodKind } from '../insights/period.js';
import { computeProfileFacts, formatProfileFacts, type ProfileFacts } from '../insights/profileFacts.js';
import { classifyQuery } from '../insights/queryClassifier.js';
import { detectAnomalies } from '../insights/anomalies.js';
import type { FinancialProfile } from '../repositories/profileRepository.js';
import type { NewInsight } from '../repositories/insightRepository.js';
import type { NewTrace } from '../repositories/traceRepository.js';
import type { RetrievalService } from '../retrieval/retrievalService.js';

/** A transaction that grounds an insight. Same shape from either grounding source. */
export type GroundingTransaction = {
  id: number;
  raw_input: string;
  amount: number;
  currency: string;
  merchant: string | null;
  category: string | null;
  transaction_date: string;
};

export type CategoryTotal = { category: string | null; total: number; count: number };

// transaction_date is ISO YYYY-MM-DD and compared lexically, so these bracket
// every possible date — reusing the ranged queries instead of adding all-time ones.
const ALL_TIME_FROM = '0000-01-01';
const ALL_TIME_TO = '9999-12-31';

/** Computed, never parsed out of the model's prose — so the UI can lay them out. */
export type PeriodStats = {
  periodLabel: string;
  spent: number;
  previousSpent: number;
  delta: number;
  deltaPercent: number | null;
  daysElapsed: number;
  daysTotal: number;
  daysRemaining: number;
  facts: ProfileFacts | null;
};

export type InsightOutcome =
  | {
      status: 'ok';
      insight: string;
      groundedIn: GroundingTransaction[];
      traceId: number;
      insightId: number;
      cached: boolean;
      stats?: PeriodStats;
      anomalies?: string[];
    }
  | { status: 'no_data'; message: string; anomalies?: string[] };

// Only the repository surface this service uses.
export type TraceWriter = { insert(t: NewTrace): number };
export type InsightStore = {
  insert(i: NewInsight): number;
  findByPeriod(period: string): { id: number; insight_text: string; trace_id: number; retrieved_transaction_ids: number[] } | undefined;
};
export type PeriodTransactionSource = {
  listByDateRange(from: string, to: string): GroundingTransaction[];
  categoryTotals(from: string, to: string): CategoryTotal[];
};
export type ProfileSource = { get(): FinancialProfile };

const formatTransactions = (rows: GroundingTransaction[]): string =>
  rows
    .map(
      (r) =>
        `- id=${r.id} | ${r.transaction_date} | ${r.currency} ${r.amount.toFixed(2)} | ` +
        `${r.merchant ?? 'no merchant'} | ${r.category ?? 'UNCATEGORISED'} | "${r.raw_input}"`,
    )
    .join('\n');

const formatTotals = (label: string, totals: CategoryTotal[]): string =>
  totals.length === 0
    ? `${label}: none`
    : `${label}:\n` +
      totals
        .map(
          (t) =>
            `- ${t.category ?? 'uncategorised'}: ${t.total.toFixed(2)} across ${t.count} transaction(s)`,
        )
        .join('\n');

const GROUNDING_RULES = `Rules:
- Use ONLY the figures in the data above. Never estimate, extrapolate, or invent a number.
- If the data does not answer the question, say so plainly rather than guessing.
- Be descriptive and factual, not judgmental. "Takeaway spending is 40% above the previous week"
  is right; "you're wasting money on takeaways" is not. No moralising, no advice unless asked.
- Refer to amounts in the currency shown.
- 2-4 sentences, plain prose, no markdown, no bullet points, no preamble.`;

const buildQueryPrompt = (query: string, rows: GroundingTransaction[]) =>
  `You are ARIA, a personal finance assistant. Answer the user's question using only their own transactions.

Question: ${query}

Their transactions relevant to this question:
${formatTransactions(rows)}

${GROUNDING_RULES}`;

// Totals-grounded, for questions that need completeness rather than relevance.
const buildAggregatePrompt = (
  query: string,
  rows: GroundingTransaction[],
  totals: CategoryTotal[],
) =>
  `You are ARIA, a personal finance assistant. Answer the user's question using only their own transactions.

Question: ${query}

${formatTotals('Complete category totals across their entire history', totals)}

All transactions:
${formatTransactions(rows)}

${GROUNDING_RULES}
- The category totals above are COMPLETE for the user's whole history. For any total
  or comparison, quote them directly. Do not re-add the individual transactions
  yourself, and do not treat a category as absent just because few rows are listed.`;

const buildPeriodPrompt = (
  period: Period,
  rows: GroundingTransaction[],
  totals: CategoryTotal[],
  previousTotals: CategoryTotal[],
  profileFacts: string | null,
) =>
  `You are ARIA, a personal finance assistant. Summarise this period's spending and flag any patterns worth noticing.

Period: ${period.kind} (${period.from} to ${period.to})

Transactions in this period:
${formatTransactions(rows)}

${formatTotals(`Category totals for this ${period.kind} (${period.from} to ${period.to})`, totals)}

${formatTotals(`Category totals for the previous ${period.kind} (${period.previousFrom} to ${period.previousTo})`, previousTotals)}
${
  profileFacts === null
    ? ''
    : `
The user's stated financial position, already calculated. Every figure here is exact —
quote them, never recompute or estimate them:
${profileFacts}
`
}
${GROUNDING_RULES}
- Any comparison must come from the two total sets above. If the previous ${period.kind} has no data,
  say there is nothing to compare against rather than implying a trend.
- Keep it to 3-4 sentences. Lead with the ceiling position if a ceiling figure is given.
- Never characterise the person or their habits. State amounts and differences only.`;

export class InsightService {
  constructor(
    private readonly claude: ClaudeAdapter,
    private readonly traces: TraceWriter,
    private readonly insights: InsightStore,
    private readonly retrieval: RetrievalService,
    private readonly transactions: PeriodTransactionSource,
    private readonly profile: ProfileSource,
  ) {}

  /**
   * Manual question. Grounding source depends on what the question needs:
   * completeness (totals, comparisons) or relevance (open-ended topics).
   */
  async answer(query: string, limit = 6): Promise<InsightOutcome> {
    if (classifyQuery(query) === 'aggregate') return this.answerAggregate(query);

    const retrieved = await this.retrieval.retrieve(query, limit);

    // Nothing matched — return honestly instead of paying for a call that can
    // only produce an ungrounded answer. Same principle as no_spend.
    if (retrieved.length === 0) {
      return {
        status: 'no_data',
        message: "I don't have any transactions matching that yet.",
      };
    }

    const rows: GroundingTransaction[] = retrieved.map(({ similarity, ...r }) => r);
    return this.generate(buildQueryPrompt(query, rows), rows, null);
  }

  /**
   * Totals/comparison question: grounded on complete category totals, the same
   * mechanism forPeriod() uses, rather than semantic top-k.
   *
   * Top-k answers "what is relevant" and gives no guarantee of complete coverage
   * within a category. A comparison built from a partial category is not merely
   * imprecise — it can invert the conclusion. RetrievalService is deliberately
   * not consulted here.
   */
  private async answerAggregate(query: string): Promise<InsightOutcome> {
    const rows = this.transactions.listByDateRange(ALL_TIME_FROM, ALL_TIME_TO);
    if (rows.length === 0) {
      return { status: 'no_data', message: "I don't have any transactions matching that yet." };
    }

    const totals = this.transactions.categoryTotals(ALL_TIME_FROM, ALL_TIME_TO);
    return this.generate(buildAggregatePrompt(query, rows, totals), rows, null);
  }

  /**
   * Periodic summary: grounding is every transaction in the window.
   *
   * Deliberately NOT routed through RetrievalService. Retrieval answers "what is
   * relevant to this question"; a period summary needs "everything that happened
   * in this window", which is a date query. Feeding a summary semantically-similar
   * rows would ground it in transactions from outside the period and produce
   * totals that don't add up.
   */
  async forPeriod(kind: PeriodKind, now: Date = new Date()): Promise<InsightOutcome> {
    const period = currentPeriod(kind, now);
    const asOf = localIsoDate(now);
    const rows = this.transactions.listByDateRange(period.from, period.to);

    // Stats and anomaly flags are derived, so they're recomputed on every read —
    // including cache hits. Nothing derived is persisted and left to go stale.
    const stats = this.buildStats(kind, period, rows, asOf);
    const anomalies = detectAnomalies(
      rows,
      new Set(Object.keys(this.profile.get().fixed_monthly_obligations)),
    );

    const existing = this.insights.findByPeriod(period.id);
    if (existing) {
      return {
        status: 'ok',
        insight: existing.insight_text,
        groundedIn: rows.filter((r) => existing.retrieved_transaction_ids.includes(r.id)),
        traceId: existing.trace_id,
        insightId: existing.id,
        cached: true,
        stats,
        anomalies,
      };
    }

    if (rows.length === 0) {
      return { status: 'no_data', message: `Nothing logged for this ${kind} yet.`, anomalies };
    }

    const totals = this.transactions.categoryTotals(period.from, period.to);
    const previousTotals = this.transactions.categoryTotals(period.previousFrom, period.previousTo);

    // Budget/debt facts apply to the monthly view only: measuring a week's spend
    // against a monthly ceiling would read as alarming when it isn't.
    const factsText = stats.facts === null ? null : formatProfileFacts(stats.facts);

    const outcome = await this.generate(
      buildPeriodPrompt(period, rows, totals, previousTotals, factsText),
      rows,
      period.id,
    );
    return outcome.status === 'ok' ? { ...outcome, stats, anomalies } : { ...outcome, anomalies };
  }

  private buildStats(
    kind: PeriodKind,
    period: Period,
    rows: GroundingTransaction[],
    asOf: string,
  ): PeriodStats {
    const sum = (xs: { amount: number }[]) =>
      Math.round(xs.reduce((s, x) => s + x.amount, 0) * 100) / 100;

    const spent = sum(rows);
    const previousSpent = sum(
      this.transactions.listByDateRange(period.previousFrom, period.previousTo),
    );

    const facts =
      kind === 'month'
        ? computeProfileFacts(
            this.profile.get(),
            period,
            this.transactions.categoryTotals(period.from, period.to),
            asOf,
          )
        : null;

    const daysTotal =
      Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86_400_000) + 1;
    const daysElapsed = Math.min(
      daysTotal,
      Math.round((Date.parse(asOf) - Date.parse(period.from)) / 86_400_000) + 1,
    );

    return {
      periodLabel: period.label,
      spent,
      previousSpent,
      delta: Math.round((spent - previousSpent) * 100) / 100,
      deltaPercent:
        previousSpent === 0 ? null : Math.round(((spent - previousSpent) / previousSpent) * 100),
      daysElapsed,
      daysTotal,
      daysRemaining: Math.max(0, daysTotal - daysElapsed),
      facts,
    };
  }

  /** The one pipeline: call Claude, trace it, persist the insight with its grounding. */
  private async generate(
    prompt: string,
    rows: GroundingTransaction[],
    period: string | null,
  ): Promise<InsightOutcome> {
    const started = Date.now();
    let text: string;
    let latencyMs: number;

    try {
      ({ text, latencyMs } = await this.claude.send(prompt));
    } catch (err) {
      // The call still happened — it still gets a trace row.
      this.traces.insert({
        call_type: 'insight',
        prompt,
        response: String(err),
        latency_ms: Date.now() - started,
        success: 0,
        related_transaction_id: null,
      });
      throw err;
    }

    const insight = text.trim();
    const traceId = this.traces.insert({
      call_type: 'insight',
      prompt,
      response: text,
      latency_ms: latencyMs,
      success: insight === '' ? 0 : 1,
      related_transaction_id: null,
    });

    if (insight === '') {
      return { status: 'no_data', message: 'ARIA returned an empty response. Try again.' };
    }

    const insightId = this.insights.insert({
      insight_text: insight,
      // The exact ids that grounded it, so any insight can be traced back to
      // precisely the rows behind it.
      retrieved_transaction_ids: rows.map((r) => r.id),
      trace_id: traceId,
      period,
    });

    return { status: 'ok', insight, groundedIn: rows, traceId, insightId, cached: false };
  }
}
