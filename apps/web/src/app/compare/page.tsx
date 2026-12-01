'use client';

import { PointerEvent, useEffect, useMemo, useState } from 'react';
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

type HoverTip = {
  date: string;
  x: number;
  ratio: number;
  nearKey: string | null;
  rows: Array<{ key: string; nameFa: string; pct: number | null }>;
};

function valueAsOf(points: Point[], date: string) {
  let chosen: Point | null = null;
  for (const point of points) {
    if (point.date <= date && (!chosen || point.date >= chosen.date)) chosen = point;
  }
  return chosen?.pct ?? null;
}

function CompareChart({ series, focusKey }: { series: Series[]; focusKey: string | null }) {
  const [hover, setHover] = useState<HoverTip | null>(null);
  const model = useMemo(() => {
    const dates = series.flatMap((item) => item.points.map((point) => point.date));
    if (dates.length < 2) return null;
    const unique = [...new Set(dates)].sort();
    const times = unique.map(dayMs);
    const t0 = times[0];
    const t1 = times[times.length - 1];
    const values = series.flatMap((item) => item.points.map((point) => point.pct));
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const pad = (max - min) * 0.08;
    return { unique, t0, t1, min: min - pad, max: max + pad };
  }, [series]);

  if (!model) {
    return <p className="py-14 text-center text-sm text-navy-800/55">برای این بازه دادهٔ کافی نیست.</p>;
  }

  const { unique, t0, t1, min, max } = model;
  const width = 760;
  const height = 288;
  const left = 56;
  const right = 16;
  const top = 12;
  const bottom = 32;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const xAt = (date: string) => {
    const ratio = t1 === t0 ? 1 : (dayMs(date) - t0) / (t1 - t0);
    return left + ratio * plotW;
  };
  const yAt = (pct: number) => top + (1 - (pct - min) / (max - min)) * plotH;
  const yTicks = [0, 1, 2, 3, 4].map((step) => min + ((max - min) * step) / 4);
  const xDates = [unique[0], unique[unique.length - 1]];
  const mid = new Date((t0 + t1) / 2).toISOString().slice(0, 10);
  if (mid !== xDates[0] && mid !== xDates[1]) xDates.splice(1, 0, mid);
  const activeKey = hover?.nearKey ?? focusKey;

  function onPointer(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * width;
    const y = ((event.clientY - rect.top) / rect.height) * height;
    if (x < left || x > width - right) {
      setHover(null);
      return;
    }
    const ratio = plotW === 0 ? 1 : Math.min(1, Math.max(0, (x - left) / plotW));
    const target = t0 + ratio * (t1 - t0);
    let date = unique[0];
    let best = Infinity;
    for (const item of unique) {
      const dist = Math.abs(dayMs(item) - target);
      if (dist < best) {
        best = dist;
        date = item;
      }
    }
    const rows = series.map((item) => ({
      key: item.key,
      nameFa: item.nameFa,
      pct: valueAsOf(item.points, date),
    }));
    let nearKey: string | null = null;
    let nearDist = 26;
    for (const row of rows) {
      if (row.pct == null) continue;
      const dist = Math.abs(yAt(row.pct) - y);
      if (dist < nearDist) {
        nearDist = dist;
        nearKey = row.key;
      }
    }
    setHover({ date, x: xAt(date), ratio, nearKey, rows });
  }

  return (
    <div className="relative" dir="ltr">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full touch-none"
        role="img"
        onPointerMove={onPointer}
        onPointerLeave={() => setHover(null)}
      >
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
          const coords = item.points.map((point) => ({
            x: xAt(point.date),
            y: yAt(point.pct),
          }));
          const line = coords.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
          const last = coords[coords.length - 1];
          const first = coords[0];
          const area =
            first && last ? `${line} L ${last.x.toFixed(1)} ${yAt(0).toFixed(1)} L ${first.x.toFixed(1)} ${yAt(0).toFixed(1)} Z` : '';
          const hot = activeKey === item.key;
          const dim = activeKey != null && !hot;
          const color = COLORS[item.key] ?? '#334155';
          return (
            <g key={item.key} opacity={dim ? 0.28 : 1}>
              <path d={area} fill={color} fillOpacity={hot ? 0.16 : 0.06} stroke="none" />
              <path
                d={line}
                fill="none"
                stroke={color}
                strokeWidth={hot ? 3 : 2.2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {last && <circle cx={last.x} cy={last.y} r={hot ? 4 : 2.6} fill={color} stroke="#fff" strokeWidth="1.2" />}
            </g>
          );
        })}
        {hover && (
          <g>
            <line x1={hover.x} x2={hover.x} y1={top} y2={top + plotH} stroke="#0f172a" strokeDasharray="3 3" strokeOpacity="0.4" />
            {hover.rows.map((row) =>
              row.pct == null ? null : (
                <circle
                  key={row.key}
                  cx={hover.x}
                  cy={yAt(row.pct)}
                  r={activeKey === row.key ? 5 : 3.4}
                  fill={COLORS[row.key] ?? '#334155'}
                  stroke="#fff"
                  strokeWidth="1.6"
                />
              ),
            )}
          </g>
        )}
        {xDates.map((date) => (
          <text key={date} x={xAt(date)} y={height - 8} textAnchor="middle" fill="#64748b" fontSize="11">
            {formatShamsiDate(date, 'short')}
          </text>
        ))}
      </svg>
      {hover && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-48 rounded-xl border border-navy-900/10 bg-white/95 px-3 py-2 shadow-lg"
          dir="rtl"
          style={{
            left: `${(hover.x / width) * 100}%`,
            transform: hover.ratio > 0.62 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
          }}
        >
          <div className="mb-1 text-xs text-navy-800/55">{formatShamsiDate(hover.date)}</div>
          {[...hover.rows]
            .sort((a, b) => (b.pct ?? -Infinity) - (a.pct ?? -Infinity))
            .map((row) => (
              <div
                key={row.key}
                className={clsx('flex items-center justify-between gap-3 text-sm leading-6', activeKey === row.key && 'font-semibold')}
              >
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: COLORS[row.key] ?? '#334155' }} />
                  {row.nameFa}
                </span>
                <span dir="ltr" className={row.pct == null ? '' : row.pct >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                  {formatPct(row.pct)}
                </span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

export default function ComparePage() {
  const router = useRouter();
  const [range, setRange] = useState<RangeKey>('month');
  const [data, setData] = useState<ComparePayload | null>(null);
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);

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
      else {
        next.add(key);
        setFocus((current) => (current === key ? null : current));
      }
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
                  onMouseEnter={() => {
                    if (!off) setFocus(item.key);
                  }}
                  onMouseLeave={() => setFocus((current) => (current === item.key ? null : current))}
                  className={clsx(
                    'rounded-full border px-3 py-1 text-sm',
                    off ? 'border-navy-900/10 text-navy-800/35' : 'border-navy-900/15 bg-white text-navy-900',
                    focus === item.key && !off && 'ring-2 ring-navy-900/20',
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
            <CompareChart key={range} series={visible} focusKey={focus} />
          )}
          <p className="text-xs leading-6 text-navy-800/55">{data.noteFa}</p>
        </section>
      )}
    </div>
  );
}
