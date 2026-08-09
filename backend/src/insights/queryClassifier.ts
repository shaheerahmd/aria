export type QueryKind =
  /** Wants a complete figure: a total, or a comparison between categories. Needs completeness. */
  | 'aggregate'
  /** Open-ended question about a topic. Needs relevance. */
  | 'open_ended';

/**
 * Why this exists: semantic top-k retrieval answers "what is relevant", which is
 * right for "tell me about my coffee habit" and WRONG for "am I spending more on
 * transport or on swimming". The latter needs every row in each category — a
 * top-k cut that drops one transport row inverts the answer. Observed live:
 * ARIA reported transport £7.00 vs swimming £12.40 because a £14.50 Uber row
 * fell outside the top 6. The real totals were £21.50 vs £12.40.
 *
 * ponytail: keyword heuristic, no model call — deterministic, free, and testable.
 * The ceiling is phrasings that imply a total without using any of these words.
 * Upgrade to a Claude classification call (or tool-use) if the trace log shows
 * real misclassifications; don't pre-emptively.
 */
const AGGREGATE_PATTERNS: RegExp[] = [
  /\bmore\s+(?:on|for)\b/i, // "more on transport or swimming"
  /\bless\s+(?:on|for)\b/i,
  /\bcompares?d?\b/i,
  /\bcomparison\b/i,
  /\bvs\.?\b/i,
  /\bversus\b/i,
  /\bdifference\s+between\b/i,
  /\bhow\s+much\b/i, // a "how much" question wants a complete number
  /\bhow\s+many\b/i,
  /\btotals?(?:led)?\b/i,
  /\baltogether\b/i,
  /\bcombined\b/i,
  /\bsum\b/i,
  /\bacross\s+all\b/i,
  /\b(?:biggest|largest|highest|most\s+expensive)\b/i,
];

export function classifyQuery(query: string): QueryKind {
  return AGGREGATE_PATTERNS.some((p) => p.test(query)) ? 'aggregate' : 'open_ended';
}
