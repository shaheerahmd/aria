import './env.js'; // must stay first — loads .env before anything reads process.env
import express from 'express';
import { db } from './db.js';
import { historyRouter } from './routes/history.js';
import { insightsRouter } from './routes/insights.js';
import { profileRouter } from './routes/profile.js';
import { transactionsRouter } from './routes/transactions.js';

const app = express();
app.use(express.json());
app.use('/api/transactions', transactionsRouter);
app.use('/api/insights', insightsRouter);
app.use('/api/profile', profileRouter);
app.use('/api/history', historyRouter);

app.get('/api/health', (_req, res) => {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r: any) => r.name);
  res.json({ ok: true, tables });
});

const port = Number(process.env.PORT) || 3001;
app.listen(port, () => console.log(`ARIA backend on http://localhost:${port}`));
