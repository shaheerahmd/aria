import { Router } from 'express';
import { historyRepository } from '../repositories/historyRepository.js';

export const historyRouter = Router();

// Its own resource rather than DELETE /api/transactions, because it also clears
// traces and insights — naming it after one of the three would understate it.
// Irreversible; the confirmation gate is in the UI.
historyRouter.delete('/', (_req, res) => {
  historyRepository.clearAll();
  res.json({ cleared: true });
});
