export type AnomalyRow = {
  id: number;
  amount: number;
  currency: string;
  merchant: string | null;
  category: string | null;
  transaction_date: string;
};

/**
 * Detected in code, not left to the model to notice.
 *
 * The duplicate-entry catch was originally something Claude happened to mention
 * mid-paragraph, which meant it appeared or vanished run to run. These checks are
 * deterministic, so a flag either fires or it doesn't — and the UI can show them
 * as their own banner instead of burying them in prose.
 */
export function detectAnomalies(
  rows: AnomalyRow[],
  /** Fixed-obligation categories (rent etc). Large by design, so never "unusual". */
  expectedLargeCategories: ReadonlySet<string> = new Set(),
): string[] {
  const flags: string[] = [];

  // Same amount, same day, same category — almost always a double-log.
  const seen = new Map<string, AnomalyRow[]>();
  for (const r of rows) {
    const key = `${r.transaction_date}|${r.amount.toFixed(2)}|${r.category ?? ''}`;
    const group = seen.get(key);
    if (group) group.push(r);
    else seen.set(key, [r]);
  }
  for (const group of seen.values()) {
    if (group.length > 1) {
      const ids = group.map((g) => `#${g.id}`).join(' and ');
      flags.push(
        `Possible duplicate: ${ids} both record ${group[0].currency} ` +
          `${group[0].amount.toFixed(2)} on ${group[0].transaction_date}.`,
      );
    }
  }

  const uncategorised = rows.filter((r) => r.category === null);
  if (uncategorised.length > 0) {
    flags.push(
      `${uncategorised.length} transaction${uncategorised.length === 1 ? '' : 's'} ` +
        `(${uncategorised.map((r) => `#${r.id}`).join(', ')}) ` +
        `${uncategorised.length === 1 ? 'has' : 'have'} no category, so ${
          uncategorised.length === 1 ? 'it is' : 'they are'
        } missing from every category total.`,
    );
  }

  // A single charge far above the rest distorts totals; worth surfacing, not judging.
  const amounts = rows.map((r) => r.amount).sort((a, b) => a - b);
  if (amounts.length >= 8) {
    const median = amounts[Math.floor(amounts.length / 2)];
    const outliers = rows.filter(
      (r) =>
        median > 0 &&
        r.amount > median * 12 &&
        !(r.category !== null && expectedLargeCategories.has(r.category)),
    );
    for (const o of outliers) {
      flags.push(
        `#${o.id} at ${o.currency} ${o.amount.toFixed(2)} is far above the typical ` +
          `transaction here (median ${o.currency} ${median.toFixed(2)}).`,
      );
    }
  }

  return flags;
}
