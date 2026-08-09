import { Router } from 'express';
import { claudeAdapter } from '../llm/claudeAdapter.js';
import type { PeriodKind } from '../insights/period.js';
import { insightRepository } from '../repositories/insightRepository.js';
import { profileRepository } from '../repositories/profileRepository.js';
import { traceRepository } from '../repositories/traceRepository.js';
import { transactionRepository } from '../repositories/transactionRepository.js';
import { EmbeddingRetrievalService } from '../retrieval/embeddingRetrievalService.js';
import { InsightService } from '../services/insightService.js';

const MAX_QUERY_CHARS = 300;
const PERIOD_KINDS: PeriodKind[] = ['day', 'week', 'month'];

const insights = new InsightService(
  claudeAdapter,
  traceRepository,
  insightRepository,
  new EmbeddingRetrievalService(transactionRepository),
  transactionRepository,
  profileRepository,
);

export const insightsRouter = Router();

insightsRouter.post('/', async (req, res) => {
  const { query } = req.body ?? {};

  if (typeof query !== 'string' || query.trim() === '') {
    return res.status(400).json({ error: 'query is required' });
  }
  if (query.length > MAX_QUERY_CHARS) {
    return res.status(400).json({ error: `query must be ${MAX_QUERY_CHARS} characters or fewer` });
  }

  try {
    res.json(await insights.answer(query));
  } catch (err) {
    res.status(502).json({ error: 'insight call failed', detail: String(err) });
  }
});

// Generated on view, not on a schedule — cached by period id, so re-opening the
// view costs nothing.
insightsRouter.get('/period/:kind', async (req, res) => {
  const kind = req.params.kind as PeriodKind;
  if (!PERIOD_KINDS.includes(kind)) {
    return res.status(400).json({ error: `kind must be one of ${PERIOD_KINDS.join(', ')}` });
  }

  try {
    res.json(await insights.forPeriod(kind));
  } catch (err) {
    res.status(502).json({ error: 'insight call failed', detail: String(err) });
  }
});
