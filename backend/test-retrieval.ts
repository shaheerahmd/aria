// Tests for semantic retrieval. Uses the REAL embedding model against a known,
// fixed set of transactions — a stubbed embedder would only prove the cosine
// arithmetic, not that retrieval actually retrieves the right rows.
// No database: the transaction source is an in-memory array.
// Run: npm -w aria-backend exec tsx -- test-retrieval.ts
import assert from 'node:assert/strict';
import { cosineSimilarity, embed, embeddingText } from './src/retrieval/embed.js';
import { EmbeddingRetrievalService } from './src/retrieval/embeddingRetrievalService.js';
import type { EmbeddedTransactionSource } from './src/retrieval/embeddingRetrievalService.js';

// ---------- cosine similarity ----------
assert.equal(cosineSimilarity([1, 0], [1, 0]), 1, 'identical vectors → 1');
assert.equal(cosineSimilarity([1, 0], [0, 1]), 0, 'orthogonal vectors → 0');
assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1, 'opposite vectors → -1');
assert.equal(cosineSimilarity([0, 0], [1, 0]), 0, 'zero vector → 0, not NaN');
// magnitude must not affect direction-only similarity
assert.ok(
  Math.abs(cosineSimilarity([3, 0], [7, 0]) - 1) < 1e-12,
  'unnormalized parallel vectors → 1',
);
assert.throws(() => cosineSimilarity([1, 0], [1, 0, 0]), /length mismatch/, 'rejects mismatch');

// ---------- fixture ----------
const fixture = [
  { id: 1, raw_input: 'flat white at Grind before work', amount: 3.4, merchant: 'Grind', category: 'coffee', transaction_date: '2026-08-03' },
  { id: 2, raw_input: 'large latte from Costa', amount: 3.85, merchant: 'Costa', category: 'coffee', transaction_date: '2026-07-31' },
  { id: 3, raw_input: 'tube fare into town', amount: 2.8, merchant: 'TfL', category: 'transport', transaction_date: '2026-08-02' },
  { id: 4, raw_input: 'uber home after the pub', amount: 14.5, merchant: 'Uber', category: 'transport', transaction_date: '2026-08-01' },
  { id: 5, raw_input: 'big shop at Tesco', amount: 47.2, merchant: 'Tesco', category: 'groceries', transaction_date: '2026-07-30' },
  { id: 6, raw_input: 'curry from Deliveroo on Friday night', amount: 24.9, merchant: 'Deliveroo', category: 'takeaway', transaction_date: '2026-07-31' },
  { id: 7, raw_input: 'pizza on Just Eat', amount: 18.5, merchant: 'Just Eat', category: 'takeaway', transaction_date: '2026-08-02' },
  { id: 8, raw_input: 'monthly gym membership', amount: 32, merchant: 'PureGym', category: 'fitness', transaction_date: '2026-08-01' },
];

// Embedded exactly the way the production save path embeds — via embeddingText,
// not raw_input, or the test would be exercising a different vector space.
const vectors = await embed(fixture.map((f) => embeddingText(f)));
const source: EmbeddedTransactionSource = {
  listWithEmbeddings: () =>
    fixture.map((f, i) => ({
      ...f,
      currency: 'GBP',
      merchant: f.merchant as string | null,
      embedding: vectors[i],
    })),
};
const retrieval = new EmbeddingRetrievalService(source);

const ids = (rows: { id: number }[]) => rows.map((r) => r.id);

// ---------- semantic retrieval ----------
{
  const top = await retrieval.retrieve('how much am I spending on coffee', 2);
  assert.deepEqual(ids(top).sort(), [1, 2], 'coffee query retrieves both coffee rows');
}

{
  // Was the headline failure when only raw_input was embedded: "big shop at
  // Tesco" outranked "pizza on Just Eat" (0.286 vs 0.226). Fixed by including
  // category in embeddingText — this is the regression guard for that.
  const top = await retrieval.retrieve('takeaway food deliveries', 2);
  assert.deepEqual(ids(top).sort(), [6, 7], 'takeaway query retrieves both takeaway rows');
}

{
  // The other raw_input-only failure: a bare "takeaways" ranked "uber home
  // after the pub" above both takeaway rows.
  const top = await retrieval.retrieve('takeaways', 2);
  assert.deepEqual(ids(top).sort(), [6, 7], 'bare category word retrieves both takeaway rows');
}

{
  const top = await retrieval.retrieve('getting around the city', 2);
  assert.deepEqual(ids(top).sort(), [3, 4], 'travel query retrieves both transport rows');
}

{
  // Semantic, not lexical: "espresso" appears in no raw_input and no category,
  // yet the top hit is a coffee row (0.425).
  //
  // STILL IMPERFECT, measured: "big shop at Tesco [groceries]" holds 2nd at
  // 0.302, just ahead of "flat white at Grind [coffee]" at 0.289. Adding
  // category narrowed that gap from 0.088 to 0.013 but did not close it —
  // short generic text stays a weak match for anything food-adjacent. Fixing
  // it properly means a better embedding model or a reranker, both of which
  // live behind RetrievalService and change no caller.
  const top = await retrieval.retrieve('espresso', 3);
  assert.ok([1, 2].includes(top[0].id), `top hit for "espresso" should be coffee, got #${top[0].id}`);
  assert.ok(
    [1, 2].every((id) => ids(top).includes(id)),
    'both coffee rows recalled within the top 3 for an unseen synonym',
  );
}

{
  // Likewise "working out" shares no word with "monthly gym membership".
  const top = await retrieval.retrieve('working out and exercise', 1);
  assert.deepEqual(ids(top), [8], 'exercise query finds the gym row with no shared words');
}

// ---------- ordering and shape ----------
{
  const top = await retrieval.retrieve('coffee', 8);
  const sims = top.map((r) => r.similarity);
  assert.deepEqual(sims, [...sims].sort((a, b) => b - a), 'results are ordered most-similar first');
  assert.ok(sims[0] > sims[sims.length - 1], 'best match beats worst match');
  assert.ok(
    [1, 2].includes(top[0].id),
    `top hit for "coffee" should be a coffee row, got #${top[0].id}`,
  );
}

{
  const top = await retrieval.retrieve('coffee', 3);
  assert.equal(top.length, 3, 'respects the limit');
  const row = top[0];
  assert.deepEqual(
    Object.keys(row).sort(),
    ['amount', 'category', 'currency', 'id', 'merchant', 'raw_input', 'similarity', 'transaction_date'].sort(),
    'returns domain rows plus similarity — no embedding leaks across the seam',
  );
}

{
  const all = await retrieval.retrieve('anything', 999);
  assert.equal(all.length, fixture.length, 'limit above row count returns everything, no error');
}

// ---------- empty history ----------
{
  const empty = new EmbeddingRetrievalService({ listWithEmbeddings: () => [] });
  assert.deepEqual(await empty.retrieve('coffee'), [], 'empty history returns [], never throws');
}

console.log('all retrieval checks passed');
