/** درصد تغییر چند سری قیمت از یک مبدأ مشترک. عدد اسمی به بیرون نمی‌رود. */

export type CompareRange = 'day' | 'week' | 'month' | 'year';

export const COMPARE_RANGES: CompareRange[] = ['day', 'week', 'month', 'year'];

const RANGE_DAYS: Record<CompareRange, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

export type DatedValue = { date: string; value: number };

export type ComparePoint = { date: string; pct: number };

export type CompareSeriesOut = {
  key: string;
  nameFa: string;
  changePct: number | null;
  points: ComparePoint[];
};

export function isCompareRange(value: string | undefined): value is CompareRange {
  return COMPARE_RANGES.includes(value as CompareRange);
}

export function addIsoDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** آخرین چاپِ تا مبدأ، صفر درصد است و بعد از آن فقط درصد تغییر می‌آید. */
export function percentPath(points: DatedValue[], from: string): ComparePoint[] | null {
  const sorted = points
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date) && p.value > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let baseline: DatedValue | null = null;
  for (const point of sorted) {
    if (point.date <= from) baseline = point;
  }
  if (!baseline) return null;
  const path: ComparePoint[] = [{ date: from, pct: 0 }];
  for (const point of sorted) {
    if (point.date <= from) continue;
    path.push({
      date: point.date,
      pct: Math.round((point.value / baseline.value - 1) * 10000) / 100,
    });
  }
  return path.length >= 2 ? path : null;
}

export function compareWindow(latestDate: string, range: CompareRange): { from: string; to: string } {
  return { from: addIsoDays(latestDate, -RANGE_DAYS[range]), to: latestDate };
}

export function buildCompare(
  range: CompareRange,
  series: Array<{ key: string; nameFa: string; points: DatedValue[] }>,
): { from: string | null; to: string | null; series: CompareSeriesOut[] } {
  let latest = '';
  for (const item of series) {
    for (const point of item.points) {
      if (point.date > latest) latest = point.date;
    }
  }
  if (!latest) return { from: null, to: null, series: [] };
  const { from, to } = compareWindow(latest, range);
  const out: CompareSeriesOut[] = [];
  for (const item of series) {
    const path = percentPath(item.points, from);
    if (!path) continue;
    out.push({
      key: item.key,
      nameFa: item.nameFa,
      changePct: path[path.length - 1]?.pct ?? null,
      points: path,
    });
  }
  return { from, to, series: out };
}
