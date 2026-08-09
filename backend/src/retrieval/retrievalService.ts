export type RetrievedTransaction = {
  id: number;
  raw_input: string;
  amount: number;
  currency: string;
  merchant: string | null;
  category: string | null;
  transaction_date: string;
  similarity: number;
};

/**
 * The retrieval seam.
 *
 * WHAT WOULD CHANGE IF THIS NEEDS TO SCALE: only the class behind this
 * interface. The current implementation embeds every transaction, holds the
 * vectors in memory, and brute-force scans them — O(n) per query, which at
 * hundreds or low thousands of rows costs well under a millisecond and returns
 * the exact top-k, not an approximation. When n gets large enough that this
 * stops being true, the replacement swaps in an ANN index (sqlite-vec, hnswlib,
 * pgvector, a hosted vector DB), or adds chunking for longer documents, or a
 * reranking pass over the top-k. Each of those is a new implements-clause.
 *
 * WHAT WOULD NOT CHANGE: this interface, and therefore every caller. The
 * insight service asks for "transactions relevant to this query" and gets rows
 * ordered by relevance. It does not know whether that ranking came from a dot
 * product over an array or a sharded HNSW graph, and it never needs to.
 *
 * That's the reason the return type is domain rows plus a `similarity` score
 * rather than anything vector-shaped: no embedding, index handle, or distance
 * metric leaks across this boundary, so nothing downstream can accidentally
 * couple itself to the current implementation.
 */
export interface RetrievalService {
  retrieve(query: string, limit?: number): Promise<RetrievedTransaction[]>;
}
