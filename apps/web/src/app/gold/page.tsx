'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { api, formatNum, getToken, getUserRole, setUserRole, UserRole } from '@/lib/api';
import { formatShamsiDate } from '@/lib/shamsi-date';

type RangeKey = 'day' | 'week' | 'month' | 'year';

type Point = { date: string; tonnes: number };

type CountryRow = {
  code: string;
  nameFa: string;
  regionFa: string;
  tonnes: number;
  sharePct: number | null;
  changeTonnes: number | null;
  totalReservesUsd: number | null;
  reportedPeriod: string;
  spark: number[];
};

type HolderRow = {
  key: string;
  nameFa: string;
  tonnes: number;
  changeTonnes: number | null;
  spark: number[];
};

type GoldPayload = {
  range: RangeKey;
  noteFa: string;
  priceUsdPerOz: number | null;
  priceDate: string | null;
  updatedAt: string | null;
  cards: {
    worldTonnes: number | null;
    reporterCount: number;
    netChangeTonnes: number | null;
    topBuyer: { nameFa: string; tonnes: number } | null;
    topSeller: { nameFa: string; tonnes: number } | null;
  };
  reserveSeries: Point[];
  flowSeries: Point[];
  countries: CountryRow[];
  holders: HolderRow[];
  holderNoteFa: string;
  forecastFa: string | null;
  forecastMissingFa: string;
  disclaimerFa: string;
};

const RANGES: Array<{ key: RangeKey; label: string }> = [
  { key: 'day', label: 'روزانه' },
  { key: 'week', label: 'هفتگی' },
  { key: 'month', label: 'ماهانه' },
  { key: 'year', label: 'سالانه' },
];

type SortKey = 'tonnes' | 'sharePct' | 'changeTonnes' | 'totalReservesUsd' | 'nameFa';

export default function GoldPage() {
  const router = useRouter();
  const [range, setRange] = useState<RangeKey>('month');
  const [data, setData] = useState<GoldPayload | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sort, setSort] = useState<SortKey>('tonnes');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    if (!getToken()) return;
    if (getUserRole() === 'ADMIN') setIsAdmin(true);
    api<{ role?: UserRole }>('/users/me')
      .then((user) => {
        if (!user.role) return;
        setUserRole(user.role);
        setIsAdmin(user.role === 'ADMIN');
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    let cancel = false;
    setError('');
    api<GoldPayload>(`/gold-market?range=${range}`)
      .then((payload) => {
        if (!cancel) setData(payload);
      })
      .catch((e) => {
        if (!cancel) setError((e as Error).message);
      });
    return () => {
      cancel = true;
    };
  }, [range, router]);

  async function refreshNow() {
    setRefreshing(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ ok: boolean; message: string }>('/gold-market/refresh', { method: 'POST' });
      if (!res.ok) setError(res.message);
      else setNotice(res.message || 'اطلاعات بازار طلا به‌روز شد.');
      const payload = await api<GoldPayload>(`/gold-market?range=${range}`);
      setData(payload);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  const countries = useMemo(() => {
    const rows = [...(data?.countries ?? [])];
    rows.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      if (sort === 'nameFa') return a.nameFa.localeCompare(b.nameFa, 'fa') * dir;
      const av = a[sort] ?? (sortDir === 'asc' ? Infinity : -Infinity);
      const bv = b[sort] ?? (sortDir === 'asc' ? Infinity : -Infinity);
      return (Number(av) - Number(bv)) * dir;
    });
    return rows;
  }, [data, sort, sortDir]);

  function toggleSort(key: SortKey) {
    if (sort === key) setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(key);
      setSortDir(key === 'nameFa' ? 'asc' : 'desc');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-navy-900">بازار طلای جهانی</h1>
          <p className="mt-1 max-w-3xl text-sm leading-7 text-navy-800/70">
            {data?.noteFa ??
              'ذخیرهٔ رسمی هر روز از صندوق بین‌المللی پول خوانده می‌شود. سهم طلا با یک قیمت برای همهٔ کشورهاست، نه ارزش دفتری.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button type="button" className="btn-primary" onClick={() => void refreshNow()} disabled={refreshing}>
              {refreshing ? 'در حال به‌روزرسانی...' : 'به‌روزرسانی اطلاعات'}
            </button>
          )}
          {RANGES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={clsx('rounded-full px-3 py-1.5 text-sm', range === item.key ? 'bg-navy-900 text-white' : 'bg-navy-50 text-navy-900')}
              onClick={() => setRange(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-3 text-sm text-red-800">{error}</p>}
      {notice && <p className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">{notice}</p>}

      {data && (
        <>
          <p className="text-sm text-navy-800/70">
            قیمت یکسان اونس:
            <span className="ms-2 font-semibold" dir="ltr">
              {data.priceUsdPerOz == null ? '—' : `${formatNum(data.priceUsdPerOz)} USD`}
            </span>
            {data.priceDate && <span className="ms-2">{formatShamsiDate(data.priceDate, 'short')}</span>}
            <span className="ms-3">کشور گزارش‌دهنده: {data.cards.reporterCount.toLocaleString('fa-IR')}</span>
          </p>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card title="ذخایر طلای جهان" value={tonLabel(data.cards.worldTonnes)} hint="جمع آخرین گزارش کشورهایی که خوانده شده" />
            <Card title="خالص تغییر این مقیاس" value={signedTon(data.cards.netChangeTonnes)} hint="مثبت یعنی افزایش ذخیره" />
            <Card
              title="بیشترین افزایش"
              value={data.cards.topBuyer ? data.cards.topBuyer.nameFa : '—'}
              hint={data.cards.topBuyer ? signedTon(data.cards.topBuyer.tonnes) : 'در این مقیاس خریدی دیده نشد'}
            />
            <Card
              title="بیشترین کاهش"
              value={data.cards.topSeller ? data.cards.topSeller.nameFa : '—'}
              hint={data.cards.topSeller ? signedTon(data.cards.topSeller.tonnes) : 'در این مقیاس فروشی دیده نشد'}
            />
          </div>

          <div className="grid gap-3 xl:grid-cols-2">
            <section className="card">
              <h2 className="mb-3 text-sm font-bold text-navy-900">خالص تغییر ذخیره</h2>
              <FlowChart points={data.flowSeries} />
            </section>
            <section className="card">
              <h2 className="mb-3 text-sm font-bold text-navy-900">روند ذخایر طلای جهان</h2>
              <LineChart points={data.reserveSeries} />
            </section>
          </div>

          <section className="card overflow-auto p-0">
            <table className="w-max min-w-full text-sm">
              <thead className="sticky top-0 z-10 bg-navy-900 text-white">
                <tr>
                  <th className="px-3 py-3 text-start">#</th>
                  <Th label="کشور" active={sort === 'nameFa'} dir={sortDir} onClick={() => toggleSort('nameFa')} />
                  <th className="px-3 py-3 text-start">منطقه</th>
                  <Th label="ذخیره (تن)" active={sort === 'tonnes'} dir={sortDir} onClick={() => toggleSort('tonnes')} />
                  <th className="px-3 py-3 text-start">روند</th>
                  <Th label="سهم طلا" active={sort === 'sharePct'} dir={sortDir} onClick={() => toggleSort('sharePct')} />
                  <Th label="تغییر این مقیاس" active={sort === 'changeTonnes'} dir={sortDir} onClick={() => toggleSort('changeTonnes')} />
                  <Th label="کل ذخایر" active={sort === 'totalReservesUsd'} dir={sortDir} onClick={() => toggleSort('totalReservesUsd')} />
                  <th className="px-3 py-3 text-start">ماه گزارش</th>
                </tr>
              </thead>
              <tbody>
                {countries.map((row, index) => (
                  <tr key={row.code} className="border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40">
                    <td className="px-3 py-2.5">{(index + 1).toLocaleString('fa-IR')}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium">{row.nameFa}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{row.regionFa}</td>
                    <td className="whitespace-nowrap px-3 py-2.5" dir="ltr">{formatTon(row.tonnes)}</td>
                    <td className="px-3 py-2.5"><TonSpark values={row.spark} label={row.nameFa} /></td>
                    <td className="whitespace-nowrap px-3 py-2.5">{row.sharePct == null ? '—' : `${formatNum(row.sharePct)}٪`}</td>
                    <td className={clsx('whitespace-nowrap px-3 py-2.5', tone(row.changeTonnes))}>{signedTon(row.changeTonnes)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{formatUsd(row.totalReservesUsd)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{formatShamsiDate(`${row.reportedPeriod}-01`, 'short')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {countries.length === 0 && <p className="p-6 text-sm text-navy-800/60">هنوز گزارش روزانهٔ طلا ذخیره نشده است.</p>}
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-navy-900">صندوق‌های طلا</h2>
            <p className="text-sm leading-7 text-navy-800/70">{data.holderNoteFa}</p>
            <div className="card overflow-auto p-0">
              <table className="w-max min-w-full text-sm">
                <thead className="bg-navy-900 text-white">
                  <tr>
                    <th className="px-3 py-3 text-start">صندوق</th>
                    <th className="px-3 py-3 text-start">موجودی (تن)</th>
                    <th className="px-3 py-3 text-start">روند</th>
                    <th className="px-3 py-3 text-start">تغییر این مقیاس</th>
                  </tr>
                </thead>
                <tbody>
                  {data.holders.map((row) => (
                    <tr key={row.key} className="border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40">
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium">{row.nameFa}</td>
                      <td className="px-3 py-2.5" dir="ltr">{formatTon(row.tonnes)}</td>
                      <td className="px-3 py-2.5"><TonSpark values={row.spark} label={row.nameFa} /></td>
                      <td className={clsx('px-3 py-2.5', tone(row.changeTonnes))}>{signedTon(row.changeTonnes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.holders.length === 0 && (
                <p className="p-6 text-sm text-navy-800/60">موجودی روزانهٔ صندوق‌ها هنوز ذخیره نشده است.</p>
              )}
            </div>
          </section>

          <section className="card space-y-2">
            <h2 className="text-base font-bold text-navy-900">پیش‌بینی این مقیاس</h2>
            <p className="text-sm leading-8 text-navy-900">{data.forecastFa || data.forecastMissingFa}</p>
            <p className="text-xs leading-6 text-navy-800/55">{data.disclaimerFa}</p>
          </section>
        </>
      )}
    </div>
  );
}

function Card({ title, value, hint }: { title: string; value: string; hint: string }) {
  return (
    <div className="card">
      <p className="text-xs text-navy-800/60">{title}</p>
      <p className="mt-2 text-lg font-bold text-navy-900">{value}</p>
      <p className="mt-1 text-xs leading-6 text-navy-800/55">{hint}</p>
    </div>
  );
}

function Th({ label, active, dir, onClick }: { label: string; active: boolean; dir: 'asc' | 'desc'; onClick: () => void }) {
  return (
    <th className="whitespace-nowrap px-3 py-3 text-start font-medium">
      <button type="button" className="font-medium text-white" onClick={onClick}>
        {label}
        {active ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );
}

function formatTon(value: number): string {
  return Math.round(value).toLocaleString('fa-IR', { maximumFractionDigits: 0 });
}

function tonLabel(value: number | null): string {
  if (value == null) return '—';
  return `${formatTon(value)} تن`;
}

function signedTon(value: number | null): string {
  if (value == null) return '—';
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toLocaleString('fa-IR', { maximumFractionDigits: 0 })} تن`;
}

function tone(value: number | null): string {
  if (value == null || Math.round(value) === 0) return '';
  return value > 0 ? 'text-emerald-700' : 'text-red-700';
}

function formatUsd(value: number | null): string {
  if (value == null) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${formatNum(value / 1e9)} میلیارد دلار`;
  if (abs >= 1e6) return `${formatNum(value / 1e6)} میلیون دلار`;
  return `${formatNum(value)} دلار`;
}

function axisDate(value: string): string {
  return value.length === 7 ? `${value}-01` : value;
}

function FlowChart({ points }: { points: Point[] }) {
  if (points.length < 1) return <p className="py-16 text-center text-sm text-navy-800/55">برای این مقیاس هنوز تغییر ذخیره ذخیره نشده است.</p>;
  const width = 760;
  const height = 280;
  const left = 56;
  const right = 12;
  const top = 12;
  const bottom = 32;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const max = Math.max(1, ...points.map((point) => Math.abs(point.tonnes)));
  const yAt = (value: number) => top + (1 - (value + max) / (2 * max)) * plotH;
  const zero = yAt(0);
  const barW = Math.max(2, plotW / points.length - 3);
  return (
    <div dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img">
        <line x1={left} x2={width - right} y1={zero} y2={zero} stroke="#0f172a" strokeDasharray="4 4" />
        {points.map((point, index) => {
          const x = left + (index + 0.5) * (plotW / points.length) - barW / 2;
          const y = yAt(Math.max(0, point.tonnes));
          const h = Math.abs(yAt(point.tonnes) - zero);
          return <rect key={point.date} x={x} y={point.tonnes >= 0 ? y : zero} width={barW} height={Math.max(h, 1)} fill={point.tonnes >= 0 ? '#15803d' : '#b91c1c'} />;
        })}
        {[points[0], points[Math.floor(points.length / 2)], points[points.length - 1]].filter(Boolean).map((point) => (
          <text key={point.date} x={left + (points.indexOf(point) + 0.5) * (plotW / points.length)} y={height - 8} textAnchor="middle" fill="#64748b" fontSize="11">
            {formatShamsiDate(axisDate(point.date), 'short')}
          </text>
        ))}
      </svg>
    </div>
  );
}

function LineChart({ points }: { points: Point[] }) {
  if (points.length < 2) return <p className="py-16 text-center text-sm text-navy-800/55">برای این مقیاس دادهٔ کافی نیست.</p>;
  const width = 760;
  const height = 280;
  const left = 56;
  const right = 12;
  const top = 12;
  const bottom = 32;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const values = points.map((point) => point.tonnes);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const xAt = (index: number) => left + (index / (points.length - 1)) * plotW;
  const yAt = (value: number) => top + (1 - (value - min) / (max - min)) * plotH;
  const d = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xAt(index).toFixed(1)} ${yAt(point.tonnes).toFixed(1)}`).join(' ');
  const labels = [0, Math.floor(points.length / 2), points.length - 1];
  return (
    <div dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img">
        <path d={d} fill="none" stroke="#b45309" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
        {labels.map((index) => (
          <text key={points[index].date} x={xAt(index)} y={height - 8} textAnchor="middle" fill="#64748b" fontSize="11">
            {formatShamsiDate(axisDate(points[index].date), 'short')}
          </text>
        ))}
      </svg>
    </div>
  );
}

function TonSpark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <span className="text-navy-800/30">—</span>;
  const w = 48;
  const h = 16;
  const pad = 2;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => w - pad - (i / (values.length - 1)) * (w - 2 * pad);
  const y = (value: number) => (max === min ? h / 2 : pad + (1 - (value - min) / span) * (h - 2 * pad));
  const first = values[0];
  const last = values[values.length - 1];
  const delta = last - first;
  const pts = values.map((value, i) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`);
  const line = `M${pts.join(' L')}`;
  const trend = Math.abs(delta) < 0.05 ? 'تقریباً ثابت' : delta > 0 ? 'افزایشی' : 'کاهشی';
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`روند ${label}: ${trend}`} className="mx-auto block">
      <title>{`روند: ${trend}`}</title>
      <path d={line} fill="none" stroke="rgb(11, 31, 58)" strokeWidth={1.2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(values.length - 1)} cy={y(last)} r={1.8} fill="rgb(11, 31, 58)" />
    </svg>
  );
}
