// Spot-check retrieval against the real database.
// Run: npm -w aria-backend exec tsx -- query-retrieval.ts "how much on takeaways"
// With no argument, runs a default set of demo queries.
import { transactionRepository } from './src/repositories/transactionRepository.js';
import { EmbeddingRetrievalService } from './src/retrieval/embeddingRetrievalService.js';

const retrieval = new EmbeddingRetrievalService(transactionRepository);

const queries =
  process.argv.slice(2).length > 0
    ? process.argv.slice(2)
    : [
        'how much am I spending on takeaways',
        'my coffee habit',
        'getting around london',
        'swimming and the gym',
      ];

console.log(`corpus: ${transactionRepository.listWithEmbeddings().length} transactions\n`);

for (const q of queries) {
  console.log(`"${q}"`);
  for (const r of await retrieval.retrieve(q, 5)) {
    const merchant = r.merchant ?? '—';
    console.log(
      `   ${r.similarity.toFixed(3)}  #${String(r.id).padStart(2)}  ` +
        `${r.currency} ${r.amount.toFixed(2).padStart(8)}  ${merchant} [${r.category}]  "${r.raw_input}"`,
    );
  }
  console.log('');
}
