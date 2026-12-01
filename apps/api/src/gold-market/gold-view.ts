import { gregorianToJalali } from '../market/option-board';

export type GoldRange = 'day' | 'week' | 'month' | 'year';

export type MonthRow = {
  countryCode: string;
  countryFa: string;
  regionFa: string;
  period: string;
  tonnes: number;
  reservesExGoldUsd: number | null;
};

export type DayRow = { dateKey: string; countryCode: string; tonnes: number };

export type EtfRow = { dateKey: string; holderKey: string; nameFa: string; tonnes: number };

export type GoldView = {
  range: GoldRange;
  grain: 'day' | 'month';
  noteFa: string;
  priceUsdPerOz: number | null;
  priceDate: string | null;
  cards: {
    worldTonnes: number | null;
    reporterCount: number;
    netChangeTonnes: number | null;
    topBuyer: { nameFa: string; tonnes: number } | null;
    topSeller: { nameFa: string; tonnes: number } | null;
  };
  reserveSeries: Array<{ date: string; tonnes: number }>;
  flowSeries: Array<{ date: string; tonnes: number }>;
  countries: Array<{
    code: string;
    nameFa: string;
    regionFa: string;
    tonnes: number;
    sharePct: number | null;
    changeTonnes: number | null;
    totalReservesUsd: number | null;
    reportedPeriod: string;
    spark: number[];
  }>;
  holders: Array<{
    key: string;
    nameFa: string;
    tonnes: number;
    changeTonnes: number | null;
    spark: number[];
  }>;
  holderNoteFa: string;
};

const RANGE_NOTE: Record<GoldRange, string> = {
  day: 'مقیاس روزانه سی روز آخرِ جمع‌آوری خود سیستم است.',
  week: 'مقیاس هفتگی شانزده هفتهٔ آخر است.',
  month: 'مقیاس ماهانه بیست‌وچهار ماه آخرِ گزارش صندوق است.',
  year: 'مقیاس سالانه ده سال آخر است.',
};

export function buildGoldView(input: {
  range: GoldRange;
  months: MonthRow[];
  days: DayRow[];
  etf: EtfRow[];
  priceUsdPerOz: number | null;
  priceDate: string | null;
}): GoldView {
  const byCountry = new Map<string, MonthRow[]>();
  for (const row of input.months) {
    const list = byCountry.get(row.countryCode) ?? [];
    list.push(row);
    byCountry.set(row.countryCode, list);
  }
  for (const list of byCountry.values()) list.sort((a, b) => a.period.localeCompare(b.period));

  const dayKeys = [...new Set(input.days.map((row) => row.dateKey))].sort();
  const useDays = (input.range === 'day' || input.range === 'week') && dayKeys.length >= 2;
  const axis = useDays ? dayAxis(input.range, dayKeys) : monthAxis(input.range, byCountry);
  const grain = useDays ? 'day' : 'month';

  const latest = new Map<string, MonthRow>();
  for (const [code, list] of byCountry) {
    const last = list[list.length - 1];
    if (last && last.tonnes > 0) latest.set(code, last);
  }

  const dayLookup = new Map<string, number>();
  for (const row of input.days) dayLookup.set(`${row.dateKey}|${row.countryCode}`, row.tonnes);
  const seriesByCountry = new Map<string, Array<number | null>>();
  for (const [code, list] of byCountry) {
    let last: number | null = null;
    const spark: Array<number | null> = [];
    for (const point of axis) {
      const tonnes = useDays ? (dayLookup.get(`${point}|${code}`) ?? null) : tonnesAtPeriod(list, point);
      if (tonnes != null) last = tonnes;
      spark.push(last);
    }
    if (spark.some((value) => value != null)) seriesByCountry.set(code, spark);
  }
  const world = axis.map((_, index) => {
    let sum = 0;
    for (const spark of seriesByCountry.values()) sum += spark[index] ?? 0;
    return Math.round(sum * 100) / 100;
  });
  const reserveSeries = axis.map((date, index) => ({ date, tonnes: world[index] ?? 0 }));
  const flowSeries = reserveSeries.map((point, index) => ({
    date: point.date,
    tonnes: index === 0 ? 0 : Math.round((point.tonnes - (reserveSeries[index - 1]?.tonnes ?? point.tonnes)) * 100) / 100,
  }));

  const ranked = [...latest.values()].sort((a, b) => b.tonnes - a.tonnes);
  const changes = ranked.map((row) => {
    const spark = (seriesByCountry.get(row.countryCode) ?? []).filter((value): value is number => value != null);
    const change = spark.length >= 2 ? Math.round((spark[spark.length - 1] - spark[0]) * 100) / 100 : null;
    return { row, spark, change };
  });
  const buyers = changes.filter((item) => item.change != null && item.change > 0).sort((a, b) => (b.change ?? 0) - (a.change ?? 0));
  const sellers = changes.filter((item) => item.change != null && item.change < 0).sort((a, b) => (a.change ?? 0) - (b.change ?? 0));
  const net = reserveSeries.length >= 2 ? Math.round((reserveSeries[reserveSeries.length - 1].tonnes - reserveSeries[0].tonnes) * 100) / 100 : null;

  const countries = changes
    .filter((item) => reportYearAfter1402(item.row.period))
    .slice(0, 20)
    .map(({ row, spark, change }) => {
    const goldUsd = input.priceUsdPerOz != null && input.priceUsdPerOz > 0 ? row.tonnes * 32150.746568627 * input.priceUsdPerOz : null;
    const share =
      goldUsd != null && row.reservesExGoldUsd != null && goldUsd + row.reservesExGoldUsd > 0
        ? Math.round((goldUsd / (goldUsd + row.reservesExGoldUsd)) * 1000) / 10
        : null;
    const total = goldUsd != null && row.reservesExGoldUsd != null ? goldUsd + row.reservesExGoldUsd : null;
    return {
      code: row.countryCode,
      nameFa: row.countryFa,
      regionFa: row.regionFa,
      tonnes: row.tonnes,
      sharePct: share,
      changeTonnes: change,
      totalReservesUsd: total,
      reportedPeriod: row.period,
      spark,
    };
  });

  const holders = buildHolders(input.etf, axis, useDays);
  const grainNote = useDays
    ? RANGE_NOTE[input.range]
    : input.range === 'day' || input.range === 'week'
      ? 'هنوز دو روز جمع‌آوری نشده، پس این مقیاس موقتاً از ماه‌های گزارش صندوق رسم شده است.'
      : RANGE_NOTE[input.range];

  return {
    range: input.range,
    grain,
    noteFa: `${grainNote} ذخیره به تن از صندوق بین‌المللی پول است و هر روز چک می‌شود. تاریخ کنار کشور آخرین ماه گزارش اوست. سهم طلا با قیمت یکسان امروز حساب شده، نه ارزش دفتری.`,
    priceUsdPerOz: input.priceUsdPerOz,
    priceDate: input.priceDate,
    cards: {
      worldTonnes: reserveSeries.length ? reserveSeries[reserveSeries.length - 1].tonnes : null,
      reporterCount: latest.size,
      netChangeTonnes: net,
      topBuyer: buyers[0]?.change != null ? { nameFa: buyers[0].row.countryFa, tonnes: buyers[0].change } : null,
      topSeller: sellers[0]?.change != null ? { nameFa: sellers[0].row.countryFa, tonnes: sellers[0].change } : null,
    },
    reserveSeries,
    flowSeries: flowSeries.slice(1),
    countries,
    holders,
    holderNoteFa:
      'این جدول موجودی صندوق‌های طلایی است که اونس خود را عمومی منتشر می‌کنند. خرید و فروش اشخاص و شرکت‌هایی مثل برکشایر در گزارش روزانهٔ رایگان نیست.',
  };
}

/** ماه گزارش روی روز اول همان ماه میلادی به شمسی سنجیده می‌شود؛ ۱۴۰۲ و قبل از آن در جدول نمی‌آید. */
function reportYearAfter1402(period: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) return false;
  const { jy } = gregorianToJalali(Number(match[1]), Number(match[2]), 1);
  return jy > 1402;
}

function dayAxis(range: GoldRange, dateKeys: string[]): string[] {
  if (range === 'week') {
    if (dateKeys.length <= 16) return dateKeys;
    const picked: string[] = [];
    for (let i = dateKeys.length - 1; i >= 0 && picked.length < 16; i -= 7) picked.push(dateKeys[i]);
    return picked.reverse();
  }
  return dateKeys.slice(-30);
}

function monthAxis(range: GoldRange, byCountry: Map<string, MonthRow[]>): string[] {
  const periods = [...new Set([...byCountry.values()].flatMap((list) => list.map((row) => row.period)))].sort();
  if (range === 'year') {
    const byYear = new Map<string, string>();
    for (const period of periods) byYear.set(period.slice(0, 4), period);
    return [...byYear.values()].slice(-10);
  }
  if (range === 'week') return periods.slice(-16);
  if (range === 'day') return periods.slice(-30);
  return periods.slice(-24);
}

function tonnesAtPeriod(list: MonthRow[], period: string): number | null {
  let found: number | null = null;
  for (const row of list) {
    if (row.period > period) break;
    found = row.tonnes;
  }
  return found;
}

function buildHolders(rows: EtfRow[], axis: string[], useDays: boolean): GoldView['holders'] {
  const byHolder = new Map<string, EtfRow[]>();
  for (const row of rows) {
    const list = byHolder.get(row.holderKey) ?? [];
    list.push(row);
    byHolder.set(row.holderKey, list);
  }
  const out: GoldView['holders'] = [];
  for (const [key, list] of byHolder) {
    list.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    const spark = axis.map((point) => {
      let found: number | null = null;
      for (const row of list) {
        const stamp = useDays ? row.dateKey : row.dateKey.slice(0, 7);
        const mark = useDays ? point : point.slice(0, 7);
        if (stamp > mark) break;
        found = row.tonnes;
      }
      return found;
    });
    const known = spark.filter((value): value is number => value != null);
    if (!known.length) continue;
    const change = known.length >= 2 ? Math.round((known[known.length - 1] - known[0]) * 100) / 100 : null;
    out.push({
      key,
      nameFa: list[list.length - 1].nameFa,
      tonnes: known[known.length - 1],
      changeTonnes: change,
      spark: spark.map((value) => value ?? known[0]),
    });
  }
  return out.sort((a, b) => b.tonnes - a.tonnes);
}
