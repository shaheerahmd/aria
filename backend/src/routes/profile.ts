import { Router } from 'express';
import { profileRepository, type FinancialProfile } from '../repositories/profileRepository.js';

export const profileRouter = Router();

profileRouter.get('/', (_req, res) => {
  res.json(profileRepository.get());
});

const isMoney = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

const isMoneyMap = (v: unknown): v is Record<string, number> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every(isMoney);

const isDebtList = (v: unknown): v is FinancialProfile['debts'] =>
  Array.isArray(v) &&
  v.every(
    (d) =>
      typeof d === 'object' &&
      d !== null &&
      typeof d.label === 'string' &&
      d.label.trim() !== '' &&
      isMoney(d.amount) &&
      (d.target_date === null || /^\d{4}-\d{2}-\d{2}$/.test(d.target_date)),
  );

const isReceivableList = (v: unknown): v is FinancialProfile['receivables'] =>
  Array.isArray(v) &&
  v.every(
    (r) =>
      typeof r === 'object' &&
      r !== null &&
      typeof r.label === 'string' &&
      r.label.trim() !== '' &&
      isMoney(r.amount),
  );

// Validated server-side regardless of what the form does — this is the only
// write path into the facts the insight prompt treats as exact.
profileRouter.put('/', (req, res) => {
  const b = req.body ?? {};
  const problems: string[] = [];

  if (!isMoney(b.monthly_budget_ceiling)) problems.push('monthly_budget_ceiling must be a number >= 0');
  if (!isMoneyMap(b.category_budgets)) problems.push('category_budgets must be an object of numbers');
  if (!isMoneyMap(b.fixed_monthly_obligations))
    problems.push('fixed_monthly_obligations must be an object of numbers');
  if (!isDebtList(b.debts))
    problems.push('debts must be [{label, amount, target_date: YYYY-MM-DD|null}]');
  if (!isReceivableList(b.receivables)) problems.push('receivables must be [{label, amount}]');
  if (!isMoney(b.savings_balance)) problems.push('savings_balance must be a number >= 0');

  if (problems.length > 0) return res.status(400).json({ error: problems.join('; ') });

  res.json(profileRepository.save(b as FinancialProfile));
});
