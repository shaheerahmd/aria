import type { ClaudeAdapter } from '../llm/claudeAdapter.js';
import type { NewTrace } from '../repositories/traceRepository.js';
import type { NewTransaction } from '../repositories/transactionRepository.js';
import { embeddingText, embedOne } from '../retrieval/embed.js';
import { validate, type Extracted, type Validation } from './extractionValidation.js';

const buildPrompt = (rawInput: string) => `You extract spending records from natural language.

Return ONLY a JSON object, no prose, no markdown fences.

If the input describes an actual spend, use exactly these keys:
  amount            number greater than 0, in major units (5.00 not 500)
  currency          ISO 4217 code, "GBP" if not stated
  merchant          string, or null if no merchant/shop is named
  category          string, a short lowercase category you judge appropriate
  transaction_date  ISO 8601 date (YYYY-MM-DD). Today is ${new Date().toISOString().slice(0, 10)}. Use today if no date is stated.

If the input does NOT describe an actual spend — no amount is stated or implied,
or it isn't about spending money at all — return exactly:
  {"error": "no spend described"}
Never invent an amount. Never return 0 as the amount.

Input: ${rawInput}`;

const buildRetryPrompt = (rawInput: string, badResponse: string, error: string) =>
  `${buildPrompt(rawInput)}

Your previous response was rejected.
Previous response: ${badResponse}
Reason: ${error}
Return corrected JSON only.`;

export type ExtractionOutcome =
  | {
      status: 'ok';
      transaction: Extracted;
      transactionId: number;
      attempts: 1 | 2;
      traceIds: number[];
    }
  | { status: 'no_spend'; attempts: 1 | 2; traceIds: number[] }
  | { status: 'failed'; error: string; lastResponse: string; attempts: 2; traceIds: number[] };

// Only the repository methods this service actually uses, so it isn't coupled to
// (or stubbed against) parts of the repositories it never touches.
export type TraceWriter = {
  insert(t: NewTrace): number;
  link(traceIds: number[], transactionId: number): void;
};
export type TransactionWriter = { insert(t: NewTransaction): number };

export class ExtractionService {
  constructor(
    private readonly claude: ClaudeAdapter,
    private readonly traces: TraceWriter,
    private readonly transactions: TransactionWriter,
  ) {}

  async extract(rawInput: string): Promise<ExtractionOutcome> {
    const traceIds: number[] = [];

    const first = await this.attempt(buildPrompt(rawInput), 'extract', traceIds);
    if (first.result.status !== 'invalid') {
      return this.settle(first.result, rawInput, 1, traceIds);
    }

    // One retry, with the failure reason appended (FR-3). Not a loop — a second
    // failure surfaces to the user rather than burning budget.
    const retryPrompt = buildRetryPrompt(rawInput, first.raw, first.result.error);
    const second = await this.attempt(retryPrompt, 'retry', traceIds);
    if (second.result.status !== 'invalid') {
      return this.settle(second.result, rawInput, 2, traceIds);
    }

    return {
      status: 'failed',
      error: second.result.error,
      lastResponse: second.raw,
      attempts: 2,
      traceIds,
    };
  }

  private async attempt(
    prompt: string,
    callType: 'extract' | 'retry',
    traceIds: number[],
  ): Promise<{ raw: string; result: Validation }> {
    const started = Date.now();
    let raw: string;
    let latencyMs: number;

    try {
      ({ text: raw, latencyMs } = await this.claude.send(prompt));
    } catch (err) {
      // The call still happened — it still gets a trace row.
      traceIds.push(
        this.traces.insert({
          call_type: callType,
          prompt,
          response: String(err),
          latency_ms: Date.now() - started,
          success: 0,
          related_transaction_id: null,
        }),
      );
      throw err;
    }

    const result = validate(raw);
    traceIds.push(
      this.traces.insert({
        call_type: callType,
        prompt,
        response: raw,
        latency_ms: latencyMs,
        // no_spend is a correct answer, not a failure — it passed validation.
        success: result.status === 'invalid' ? 0 : 1,
        related_transaction_id: null,
      }),
    );

    return { raw, result };
  }

  // Only 'ok' reaches the transactions table. no_spend and failed stay trace-only.
  private async settle(
    result: Validation,
    rawInput: string,
    attempts: 1 | 2,
    traceIds: number[],
  ): Promise<ExtractionOutcome> {
    if (result.status === 'no_spend') return { status: 'no_spend', attempts, traceIds };

    const transaction = (result as { value: Extracted }).value;
    const transactionId = this.transactions.insert({
      raw_input: rawInput,
      ...transaction,
      extraction_attempt: attempts,
      // Embedded at save time so retrieval never has to re-embed history.
      embedding: await embedOne(embeddingText({ raw_input: rawInput, category: transaction.category })),
    });
    this.traces.link(traceIds, transactionId);

    return { status: 'ok', transaction, transactionId, attempts, traceIds };
  }
}
