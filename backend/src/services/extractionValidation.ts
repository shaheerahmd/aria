export type Extracted = {
  amount: number;
  currency: string;
  merchant: string | null;
  category: string;
  transaction_date: string;
};

export type Validation =
  | { status: 'ok'; value: Extracted }
  | { status: 'no_spend' }
  | { status: 'invalid'; error: string };

// Models wrap JSON in ```json fences maybe half the time. That's presentation,
// not malformed output — strip it before parsing so the retry is reserved for
// responses that are actually broken.
export function stripFences(text: string): string {
  const t = text.trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
  return fenced ? fenced[1].trim() : t;
}

export function validate(rawResponse: string): Validation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(rawResponse));
  } catch (err) {
    return { status: 'invalid', error: `response was not valid JSON: ${(err as Error).message}` };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { status: 'invalid', error: 'response was not a JSON object' };
  }
  const o = parsed as Record<string, unknown>;

  // Any string `error` field means "input described no spend". Deliberately not
  // an exact-string match on "no spend described" — models drift on wording and
  // a retry over phrasing would be wasted spend.
  if (typeof o.error === 'string' && o.error.trim() !== '') return { status: 'no_spend' };

  const problems: string[] = [];

  // > 0, not just "is a number": a fabricated amount of 0 is the failure mode
  // this catches when the model fills in a record instead of using the error path.
  if (typeof o.amount !== 'number' || !Number.isFinite(o.amount) || o.amount <= 0) {
    problems.push(`"amount" must be a number greater than 0, got ${JSON.stringify(o.amount)}`);
  }
  if (typeof o.currency !== 'string' || !/^[A-Z]{3}$/.test(o.currency)) {
    problems.push(`"currency" must be a 3-letter ISO 4217 code, got ${JSON.stringify(o.currency)}`);
  }
  if (o.merchant !== null && typeof o.merchant !== 'string') {
    problems.push(`"merchant" must be a string or null, got ${JSON.stringify(o.merchant)}`);
  }
  if (typeof o.category !== 'string' || o.category.trim() === '') {
    problems.push(`"category" must be a non-empty string, got ${JSON.stringify(o.category)}`);
  }
  if (typeof o.transaction_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.transaction_date)) {
    problems.push(
      `"transaction_date" must be YYYY-MM-DD, got ${JSON.stringify(o.transaction_date)}`,
    );
  }

  if (problems.length > 0) return { status: 'invalid', error: problems.join('; ') };

  return {
    status: 'ok',
    value: {
      amount: o.amount as number,
      currency: o.currency as string,
      merchant: (o.merchant as string | null) ?? null,
      category: o.category as string,
      transaction_date: o.transaction_date as string,
    },
  };
}
