import { Router } from 'express';
import { claudeAdapter } from '../llm/claudeAdapter.js';
import { profileRepository } from '../repositories/profileRepository.js';
import { traceRepository } from '../repositories/traceRepository.js';
import { transactionRepository } from '../repositories/transactionRepository.js';
import { embeddingText, embedOne } from '../retrieval/embed.js';
import { ExtractionService } from '../services/extractionService.js';

const MAX_INPUT_CHARS = 500;

const extraction = new ExtractionService(claudeAdapter, traceRepository, transactionRepository);

export const transactionsRouter = Router();

transactionsRouter.get('/', (_req, res) => {
  res.json(transactionRepository.list());
});

// Powers the category dropdown: whatever the LLM has actually assigned so far,
// plus the budgeted ones, so a fresh DB still offers sensible choices.
transactionsRouter.get('/categories', (_req, res) => {
  const used = transactionRepository.distinctCategories();
  const budgeted = Object.keys(profileRepository.get().category_budgets);
  res.json([...new Set([...used, ...budgeted])].sort());
});

const MAX_CATEGORY_CHARS = 40;

transactionsRouter.patch('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be an integer' });

  const { category } = req.body ?? {};
  const isClear = category === null;
  if (!isClear && (typeof category !== 'string' || category.trim() === '')) {
    return res.status(400).json({ error: 'category must be a non-empty string, or null to clear' });
  }
  if (!isClear && category.length > MAX_CATEGORY_CHARS) {
    return res.status(400).json({ error: `category must be ${MAX_CATEGORY_CHARS} characters or fewer` });
  }

  const existing = transactionRepository.find(id);
  if (!existing) return res.status(404).json({ error: 'no such transaction' });

  const next = isClear ? null : category.trim().toLowerCase();
  transactionRepository.setCategory(id, next);

  // category is part of embeddingText, so the stored vector is now stale.
  // Re-embed here or retrieval quietly degrades for this row.
  transactionRepository.setEmbedding(
    id,
    await embedOne(embeddingText({ raw_input: existing.raw_input, category: next })),
  );

  res.json({ id, category: next, reembedded: true });
});

transactionsRouter.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id must be an integer' });

  // Irreversible; the confirmation gate is in the UI, same as Clear history.
  if (!transactionRepository.remove(id)) {
    return res.status(404).json({ error: 'no such transaction' });
  }
  res.json({ deleted: id });
});

transactionsRouter.post('/extract', async (req, res) => {
  const { text } = req.body ?? {};

  if (typeof text !== 'string' || text.trim() === '') {
    return res.status(400).json({ error: 'text is required' });
  }
  if (text.length > MAX_INPUT_CHARS) {
    return res.status(400).json({ error: `text must be ${MAX_INPUT_CHARS} characters or fewer` });
  }

  let outcome;
  try {
    outcome = await extraction.extract(text);
  } catch (err) {
    return res.status(502).json({ error: 'extraction call failed', detail: String(err) });
  }

  switch (outcome.status) {
    case 'ok':
      return res.json(outcome);
    case 'no_spend':
      return res.json({ ...outcome, message: 'nothing to log here' });
    case 'failed':
      // Never fails silently (NFR-2).
      return res.status(422).json(outcome);
  }
});
