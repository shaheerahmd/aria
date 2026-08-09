import { cosineSimilarity, embedOne } from './embed.js';
import type { RetrievalService, RetrievedTransaction } from './retrievalService.js';

// Just enough of the repository for retrieval to do its job — lets the tests
// supply a known set of rows without a database.
export type EmbeddedTransactionSource = {
  listWithEmbeddings(): Array<Omit<RetrievedTransaction, 'similarity'> & { embedding: number[] }>;
};

export class EmbeddingRetrievalService implements RetrievalService {
  constructor(private readonly source: EmbeddedTransactionSource) {}

  async retrieve(query: string, limit = 5): Promise<RetrievedTransaction[]> {
    const rows = this.source.listWithEmbeddings();
    if (rows.length === 0) return [];

    const queryVector = await embedOne(query);

    return rows
      .map(({ embedding, ...row }) => ({
        ...row,
        similarity: cosineSimilarity(queryVector, embedding),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit);
  }
}
