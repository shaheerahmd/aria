// Generates ~90 days of realistic-but-INVENTED spending history, then embeds
// every row. Wipes existing transaction history first — this replaces the seed
// set rather than adding to it.
//
// This data is FABRICATED. It is not anyone's real spending.
// Deterministic: a fixed PRNG seed means re-running produces identical data,
// so a demo or a test can rely on the numbers.
// Run: npm -w aria-backend exec tsx -- seed-transactions.ts
import { db } from './src/db.js';
import { historyRepository } from './src/repositories/historyRepository.js';
import { transactionRepository } from './src/repositories/transactionRepository.js';
import { embed, embeddingText } from './src/retrieval/embed.js';

const DAYS = 90;

// mulberry32 — tiny, seeded, good enough for plausible variance.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20260807);
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
const money = (lo: number, hi: number) => Math.round(between(lo, hi) * 100) / 100;
const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => {
  const out = new Date(d);
  out.setUTCDate(out.getUTCDate() + n);
  return out;
};

type Row = {
  raw_input: string;
  amount: number;
  merchant: string | null;
  category: string | null;
  transaction_date: string;
};

const today = new Date(Date.UTC(2026, 7, 7)); // pinned so the data set is stable
const start = addDays(today, -(DAYS - 1));
const rows: Row[] = [];

const days: Date[] = [];
for (let i = 0; i < DAYS; i++) days.push(addDays(start, i));

// ---------- recurring, same day each month ----------
const RECURRING = [
  { day: 1, label: 'rent', amount: 600, merchant: 'Landlord', category: 'rent', text: 'rent paid' },
  { day: 2, label: 'gym', amount: 19.99, merchant: 'PureGym', category: 'fitness', text: 'monthly gym membership' },
  { day: 3, label: 'apple', amount: 8.99, merchant: 'Apple', category: 'subscriptions', text: 'apple subscription' },
  { day: 5, label: 'spotify', amount: 11.99, merchant: 'Spotify', category: 'subscriptions', text: 'spotify monthly' },
  { day: 12, label: 'netflix', amount: 10.99, merchant: 'Netflix', category: 'subscriptions', text: 'netflix' },
  { day: 15, label: 'phone', amount: 42, merchant: 'Vodafone', category: 'subscriptions', text: 'phone bill' },
  { day: 20, label: 'insurance', amount: 14, merchant: 'Aviva', category: 'subscriptions', text: 'contents insurance' },
  { day: 24, label: 'dropbox', amount: 9.99, merchant: 'Dropbox', category: 'subscriptions', text: 'dropbox storage' },
];

for (const d of days) {
  for (const r of RECURRING) {
    if (d.getUTCDate() === r.day) {
      rows.push({
        raw_input: r.text,
        amount: r.amount,
        merchant: r.merchant,
        category: r.category,
        transaction_date: iso(d),
      });
    }
  }
}

// ---------- groceries: ~£250/month across several trips a week ----------
const GROCERS = ['Tesco', 'Sainsbury’s', 'Co-op', 'Lidl', 'Aldi'];
for (const d of days) {
  // ~3 shops a week
  // ~£250/month: rate x mean basket tuned to land there, with real variance.
  if (rand() < 0.5) {
    const big = rand() < 0.2;
    const shop = pick(GROCERS);
    const amount = big ? money(30, 44) : money(5, 16);
    rows.push({
      raw_input: big ? `big shop at ${shop}` : `${pick(['bits from', 'few things from', 'milk and bread from'])} ${shop}`,
      amount,
      merchant: shop,
      category: 'groceries',
      transaction_date: iso(d),
    });
  }
}

// ---------- travel: ~£100/month, small and frequent ----------
for (const d of days) {
  // ~£100/month: mostly small fares, occasional Uber.
  if (rand() < 4 / 7) {
    const uber = rand() < 0.18;
    rows.push({
      raw_input: uber ? 'uber home' : pick(['tube fare', 'bus into town', 'tfl journey', 'train ticket']),
      amount: uber ? money(9, 17) : money(2.4, 6),
      merchant: uber ? 'Uber' : 'TfL',
      category: 'travel',
      transaction_date: iso(d),
    });
  }
}

// ---------- takeaway: normal ~£125/month, July is the genuine outlier ----------
// Rates are (target monthly spend) / (days x mean order of ~£16.40).
// Only June and July are complete months inside a 90-day window, so exactly one
// runs hot — making both high would leave no baseline for the outlier to stand
// against, which is the whole point of having one.
const TAKEAWAY_RATE: Record<string, number> = {
  '2026-05': 0.29, // partial window, normal pace
  '2026-06': 0.29, // normal
  '2026-07': 0.394, // the outlier (~£200)
  '2026-08': 0.32, // running mildly over budget so far (~£155 pace)
};
const TAKEAWAYS = [
  { text: 'curry from Deliveroo', merchant: 'Deliveroo', lo: 18, hi: 28 },
  { text: 'pizza on Just Eat', merchant: 'Just Eat', lo: 14, hi: 22 },
  { text: 'kebab on the way home', merchant: null, lo: 7, hi: 11 },
  { text: 'thai takeaway', merchant: 'Deliveroo', lo: 20, hi: 30 },
  { text: 'burger and chips', merchant: 'Uber Eats', lo: 12, hi: 18 },
  { text: 'lunch at Pret', merchant: 'Pret', lo: 6, hi: 11 },
];
for (const d of days) {
  const monthKey = iso(d).slice(0, 7);
  if (rand() < (TAKEAWAY_RATE[monthKey] ?? 0.34)) {
    const t = pick(TAKEAWAYS);
    rows.push({
      raw_input: t.text,
      amount: money(t.lo, t.hi),
      merchant: t.merchant,
      category: 'takeaway',
      transaction_date: iso(d),
    });
  }
}

// ---------- coffee: small, frequent, uncategorised in the budget on purpose ----------
for (const d of days) {
  if (rand() < 2 / 7) {
    const shop = pick(['Grind', 'Costa', 'Pret', 'Black Sheep']);
    rows.push({
      raw_input: `${pick(['flat white', 'latte', 'americano'])} at ${shop}`,
      amount: money(2.6, 4.2),
      merchant: shop,
      category: 'coffee',
      transaction_date: iso(d),
    });
  }
}

// ---------- realistic data-quality quirks ----------
// Two, both of a kind that genuinely happens — not manufactured drama.
// 1. A takeaway that landed in `food` instead of `takeaway`, so category
//    totals under-report takeaway. Mirrors the pizza/food case already seen.
rows.push({
  raw_input: 'chinese takeaway friday night',
  amount: 26.4,
  merchant: 'Deliveroo',
  category: 'food',
  transaction_date: '2026-07-17',
});
// 2. Two rows the extractor never managed to categorise at all.
rows.push({
  raw_input: 'paid that thing back',
  amount: 20,
  merchant: null,
  category: null,
  transaction_date: '2026-07-29',
});
rows.push({
  raw_input: 'spent 6.50 at the shop',
  amount: 6.5,
  merchant: null,
  category: null,
  transaction_date: '2026-08-04',
});

rows.sort((a, b) => a.transaction_date.localeCompare(b.transaction_date));

// ---------- write ----------
historyRepository.clearAll();

const vectors = await embed(rows.map((r) => embeddingText(r)));
const insertAll = db.transaction(() => {
  rows.forEach((r, i) => {
    transactionRepository.insert({
      raw_input: r.raw_input,
      amount: r.amount,
      currency: 'GBP',
      merchant: r.merchant,
      category: r.category,
      transaction_date: r.transaction_date,
      extraction_attempt: 1,
      embedding: vectors[i],
    });
  });
});
insertAll();

// ---------- report what was generated ----------
console.log(`seeded ${rows.length} transactions from ${iso(start)} to ${iso(today)}\n`);

const byMonth = db
  .prepare(
    `SELECT substr(transaction_date,1,7) AS month,
            COALESCE(category,'(uncategorised)') AS category,
            ROUND(SUM(amount),2) AS total, COUNT(*) AS n
     FROM transactions GROUP BY month, category ORDER BY month, total DESC`,
  )
  .all() as Array<{ month: string; category: string; total: number; n: number }>;

let current = '';
for (const r of byMonth) {
  if (r.month !== current) {
    current = r.month;
    const t = db
      .prepare(
        `SELECT ROUND(SUM(amount),2) AS total FROM transactions WHERE substr(transaction_date,1,7) = ?`,
      )
      .get(r.month) as { total: number };
    console.log(`${r.month}  — total £${t.total.toFixed(2)}`);
  }
  console.log(`   ${r.category.padEnd(16)} £${r.total.toFixed(2).padStart(8)}  (${r.n})`);
}
