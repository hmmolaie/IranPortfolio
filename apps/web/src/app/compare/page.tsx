'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { api, getToken } from '@/lib/api';
import { formatShamsiDate } from '@/lib/shamsi-date';

type RangeKey = 'day' | 'week' | 'month' | 'year';

type Point = { date: string; pct: number };

type Series = {
  key: string;
  nameFa: string;
  changePct: number | null;
  points: Point[];
};

type ComparePayload = {
  range: RangeKey;
  from: string | null;
  to: string | null;
  noteFa: string;
  series: Series[];
};

const RANGES: Array<{ key: RangeKey; label: string }> = [
  { key: 'day', label: 'روزانه' },
  { key: 'week', label: 'هفتگی' },
  { key: 'month', label: 'ماهانه' },
  { key: 'year', label: 'سالانه' },
];

const COLORS: Record<string, string> = {
  total: '#0f766e',
  equalWeight: '#7c3aed',
  totalUsd: '#1d4ed8',
  equalWeightUsd: '#6d28d9',
  usd: '#c2410c',
  gold: '#b45309',
};

function formatPct(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;
}

function dayMs(iso: string) {
  return new Date(`${iso}T12:00:00Z`).getTime();
}

function CompareChart({ series }: { series: Series[] }) {
  const dates = series.flatMap((item) => item.points.map((point) => point.date));
  if (dates.length < 2) {
    return <p className="py-16 text-center text-sm text-navy-800/55">برای این بازه دادهٔ کافی نیست.</p>;
  }
  const times = dates.map(dayMs);
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const values = series.flatMap((item) => item.points.map((point) => point.pct));
  let min = Math.min(0, ...values);
  let max = Math.max(0, ...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const pad = (max - min) * 0.08;
  min -= pad;
  max += pad;

  const width = 760;
  const height = 320;
  const left = 56;
  const right = 16;
  const top = 16;
  const bottom = 36;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const xAt = (date: string) => {
    const ratio = t1 === t0 ? 1 : (dayMs(date) - t0) / (t1 - t0);
    return left + (1 - ratio) * plotW;
  };
  const yAt = (pct: number) => top + (1 - (pct - min) / (max - min)) * plotH;

  const yTicks = [0, 1, 2, 3, 4].map((step) => min + ((max - min) * step) / 4);
  const xDates = [dates.reduce((a, b) => (a < b ? a : b)), dates.reduce((a, b) => (a > b ? a : b))];
  const mid = new Date((t0 + t1) / 2).toISOString().slice(0, 10);
  if (mid !== xDates[0] && mid !== xDates[1]) xDates.splice(1, 0, mid);

  return (
    <div dir="ltr">
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img">
      {yTicks.map((tick) => (
        <g key={tick}>
          <line x1={left} x2={width - right} y1={yAt(tick)} y2={yAt(tick)} stroke="#e2e8f0" />
          <text x={left - 8} y={yAt(tick) + 4} textAnchor="end" fill="#64748b" fontSize="11">
            {formatPct(Math.round(tick * 10) / 10)}
          </text>
        </g>
      ))}
      <line x1={left} x2={width - right} y1={yAt(0)} y2={yAt(0)} stroke="#0f172a" strokeDasharray="4 4" />
      {series.map((item) => {
        const d = item.points
          .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xAt(point.date).toFixed(1)} ${yAt(point.pct).toFixed(1)}`)
          .join(' ');
        return (
          <path
            key={item.key}
            d={d}
            fill="none"
            stroke={COLORS[item.key] ?? '#334155'}
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        );
      })}
      {xDates.map((date) => (
        <text key={date} x={xAt(date)} y={height - 10} textAnchor="middle" fill="#64748b" fontSize="11">
          {formatShamsiDate(date, 'short')}
        </text>
      ))}
    </svg>
    </div>
  );
}

export default function ComparePage() {
  const router = useRouter();
  const [range, setRange] = useState<RangeKey>('month');
  const [data, setData] = useState<ComparePayload | null>(null);
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    let cancel = false;
    setError('');
    api<ComparePayload>(`/market/compare?range=${range}`)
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

  const visible = useMemo(
    () => (data?.series ?? []).filter((item) => !hidden.has(item.key) && item.points.length >= 2),
    [data, hidden],
  );
  const bestKey = useMemo(() => {
    const ranked = [...visible].sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity));
    return ranked[0]?.key ?? null;
  }, [visible]);

  function toggle(key: string) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">مقایسه بازده بازارها</h1>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-navy-800/70">
            شاخص کل، شاخص هم‌وزن، نسخهٔ دلاری آن‌ها، دلار آزاد و طلای ۱۸ عیار از یک مبدأ مشترک. فقط درصد رشد و افت نشان داده می‌شود.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {RANGES.map((item) => (
            <button
              key={item.key}
              type="button"
              className={clsx(
                'rounded-full px-4 py-1.5 text-sm',
                range === item.key ? 'bg-navy-900 text-white' : 'bg-navy-50 text-navy-800',
              )}
              onClick={() => setRange(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="text-sm text-navy-800/60">در حال بارگذاری...</p>}

      {data && (
        <section className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-navy-800/60">
            <span>
              {data.from && data.to
                ? `از ${formatShamsiDate(data.from, 'short')} تا ${formatShamsiDate(data.to, 'short')}`
                : 'بازه‌ای با دادهٔ کافی پیدا نشد'}
            </span>
            {bestKey && (
              <span>
                بیشترین بازده:{' '}
                <strong className="text-navy-900">
                  {data.series.find((item) => item.key === bestKey)?.nameFa}{' '}
                  {formatPct(data.series.find((item) => item.key === bestKey)?.changePct)}
                </strong>
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {data.series.map((item) => {
              const off = hidden.has(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => toggle(item.key)}
                  className={clsx(
                    'rounded-full border px-3 py-1 text-sm',
                    off ? 'border-navy-900/10 text-navy-800/35' : 'border-navy-900/15 bg-white text-navy-900',
                  )}
                >
                  <span
                    className="me-1 inline-block h-2.5 w-2.5 rounded-full"
                    style={{ background: off ? '#cbd5e1' : COLORS[item.key] ?? '#334155' }}
                  />
                  {item.nameFa}
                  <span className="ms-2 font-semibold" dir="ltr">
                    {formatPct(item.changePct)}
                  </span>
                </button>
              );
            })}
          </div>

          {data.series.length === 0 ? (
            <p className="py-10 text-center text-sm text-navy-800/55">
              برای این بازه هنوز دادهٔ کافی از بورس، دلار یا طلا ذخیره نشده است.
            </p>
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-navy-800/55">حداقل یک بازار را برای نمودار روشن کنید.</p>
          ) : (
            <CompareChart series={visible} />
          )}
          <p className="text-xs leading-6 text-navy-800/55">{data.noteFa}</p>
        </section>
      )}
    </div>
  );
}
