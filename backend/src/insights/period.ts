export type PeriodKind = 'day' | 'week' | 'month';

export type Period = {
  kind: PeriodKind;
  /** Cache key stored on insights.period, e.g. 'week:2026-W32'. */
  id: string;
  /** Inclusive ISO date bounds, matching transaction_date's YYYY-MM-DD format. */
  from: string;
  to: string;
  label: string;
  /** The equivalent window immediately before, for honest period-over-period comparison. */
  previousFrom: string;
  previousTo: string;
};

const iso = (y: number, m: number, d: number): string =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Local calendar parts lifted into a UTC instant, so day arithmetic can't be
// shifted by a DST boundary partway through a week.
const utcOf = (date: Date): Date =>
  new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));

const format = (d: Date): string => iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());

/**
 * Today's date as the user experiences it. Must be used instead of
 * `toISOString().slice(0,10)`: that converts to UTC first, so anywhere east of
 * UTC it reports yesterday for part of the day, which silently shifts
 * "days remaining" by one. Period bounds are computed from local parts, so
 * anything compared against them has to be too.
 */
export const localIsoDate = (d: Date = new Date()): string =>
  iso(d.getFullYear(), d.getMonth() + 1, d.getDate());

const shiftDays = (d: Date, days: number): Date => {
  const out = new Date(d);
  out.setUTCDate(out.getUTCDate() + days);
  return out;
};

/** ISO-8601 week number: weeks run Monday–Sunday and belong to the year containing their Thursday. */
export function isoWeek(date: Date): { year: number; week: number } {
  const thursday = utcOf(date);
  const isoDayOfWeek = thursday.getUTCDay() === 0 ? 7 : thursday.getUTCDay(); // Mon=1..Sun=7
  thursday.setUTCDate(thursday.getUTCDate() + 4 - isoDayOfWeek);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return { year: thursday.getUTCFullYear(), week };
}

export function currentPeriod(kind: PeriodKind, now: Date = new Date()): Period {
  const today = utcOf(now);

  if (kind === 'day') {
    const day = format(today);
    const yesterday = format(shiftDays(today, -1));
    return {
      kind,
      id: `day:${day}`,
      from: day,
      to: day,
      label: day,
      previousFrom: yesterday,
      previousTo: yesterday,
    };
  }

  if (kind === 'week') {
    const isoDayOfWeek = today.getUTCDay() === 0 ? 7 : today.getUTCDay();
    const monday = shiftDays(today, 1 - isoDayOfWeek);
    const sunday = shiftDays(monday, 6);
    const { year, week } = isoWeek(now);
    return {
      kind,
      id: `week:${year}-W${String(week).padStart(2, '0')}`,
      from: format(monday),
      to: format(sunday),
      label: `week of ${format(monday)}`,
      previousFrom: format(shiftDays(monday, -7)),
      previousTo: format(shiftDays(monday, -1)),
    };
  }

  const year = today.getUTCFullYear();
  const month = today.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prevMonthEnd = new Date(Date.UTC(year, month - 1, 0));
  const prevYear = prevMonthEnd.getUTCFullYear();
  const prevMonth = prevMonthEnd.getUTCMonth() + 1;
  return {
    kind,
    id: `month:${year}-${String(month).padStart(2, '0')}`,
    from: iso(year, month, 1),
    to: iso(year, month, lastDay),
    label: `${year}-${String(month).padStart(2, '0')}`,
    previousFrom: iso(prevYear, prevMonth, 1),
    previousTo: format(prevMonthEnd),
  };
}
