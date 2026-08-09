import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

// all-MiniLM-L6-v2: 384 dims, runs locally, no API key, no per-call cost.
const MODEL = 'Xenova/all-MiniLM-L6-v2';

let extractorPromise: Promise<FeatureExtractionPipeline> | undefined;

// Lazy + memoized: the first call pays the model load (~1s warm, longer on the
// very first run while it downloads), every call after that is free. Loading at
// import time would block server startup for no reason.
const getExtractor = () => (extractorPromise ??= pipeline('feature-extraction', MODEL));

/**
 * The text that actually gets embedded for a transaction.
 *
 * Appending the LLM-assigned category measurably sharpens retrieval over
 * embedding raw_input alone — on a 22-row corpus, "how much am I spending on
 * takeaways" went from returning zero takeaway rows in its top 3 to ranking one
 * first. Every producer of a transaction embedding must go through here, or the
 * stored vectors and the query-time vectors drift out of the same space.
 */
export const embeddingText = (t: { raw_input: string; category: string | null }): string =>
  `${t.raw_input} [${t.category ?? 'uncategorised'}]`;

export async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const extractor = await getExtractor();
  const output = await extractor(texts, { pooling: 'mean', normalize: true });
  return output.tolist() as number[][];
}

export async function embedOne(text: string): Promise<number[]> {
  return (await embed([text]))[0];
}

// Full cosine rather than a bare dot product. The model is asked for normalized
// vectors, which makes the magnitudes 1 and the two identical — but relying on
// that would silently produce wrong rankings if normalize ever changed.
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`vector length mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}
