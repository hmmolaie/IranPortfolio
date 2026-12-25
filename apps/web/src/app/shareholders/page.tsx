'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { api, getToken } from '@/lib/api';
import { formatShamsiDate } from '@/lib/shamsi-date';
import { WeightSparkline } from '@/components/WeightSparkline';

type RangeKey = 'week' | 'month' | 'year';

const RANGES: Array<{ key: RangeKey; label: string; hint: string }> = [
  { key: 'week', label: 'هفتگی', hint: 'هفتهٔ گذشته' },
  { key: 'month', label: 'ماهانه', hint: 'ماه گذشته' },
  { key: 'year', label: 'سالانه', hint: 'سال گذشته' },
];

type Holder = {
  id: string;
  nameFa: string;
  rank: number;
  stockCount: number;
  hemmat: number;
  spark: Array<number | null>;
};

type SortKey = 'rank' | 'nameFa' | 'stockCount' | 'hemmat';

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: 'rank', label: 'ردیف' },
  { key: 'nameFa', label: 'سهامدار' },
  { key: 'stockCount', label: 'تعداد سهم در پرتفو' },
  { key: 'hemmat', label: 'مبلغ پرتفو (همت)' },
];

function formatHemmat(n: number) {
  const digits = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
  return n.toLocaleString('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: digits });
}

export default function ShareholdersPage() {
  const router = useRouter();
  const [items, setItems] = useState<Holder[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('hemmat');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [range, setRange] = useState<RangeKey>('month');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    setLoading(true);
    setError('');
    api<{ items: Holder[]; range: RangeKey; from: string | null; to: string | null }>(
      `/market/shareholders?range=${range}`,
    )
      .then((data) => {
        setItems(data.items);
        setFrom(data.from);
        setTo(data.to);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [range, router]);

  const shown = useMemo(() => {
    const text = query.trim();
    const filtered = text ? items.filter((row) => row.nameFa.includes(text)) : items;
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === 'nameFa') return a.nameFa.localeCompare(b.nameFa, 'fa') * dir;
      const delta = (a[sortKey] - b[sortKey]) * dir;
      return delta || a.rank - b.rank;
    });
  }, [items, query, sortKey, sortDir]);

  function onSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDir(key === 'nameFa' || key === 'rank' ? 'asc' : 'desc');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-navy-900">سهامداران عمده</h1>
          <p className="mt-1 max-w-3xl text-sm leading-7 text-navy-800/70">
            همهٔ سهامداران عمدهٔ بازار تهران که در به‌روزرسانی روزانه ذخیره شده‌اند. مبلغ پرتفو ارزش روزِ سهم‌هاست و همت یعنی هزار میلیارد ریال. نمودار روند، ارزش همان سهم‌ها را با قیمت امروز در بازهٔ انتخاب‌شده نشان می‌دهد؛ صعود یعنی خرید و ورود پول، نزول یعنی فروش و خروج پول. با کلیک روی هر نام، سهم‌ها جدا دیده می‌شود.
          </p>
          {from && to && (
            <p className="mt-1 text-sm text-navy-800/60">
              بازهٔ نمودار: {RANGES.find((item) => item.key === range)?.hint}، از {formatShamsiDate(from)} تا {formatShamsiDate(to)}
            </p>
          )}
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
      <input
        className="input max-w-sm"
        placeholder="نام سهامدار"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p className="rounded-lg bg-red-50 px-3 py-3 text-sm text-red-800">{error}</p>}
      {loading && <p className="text-sm text-navy-800/60">در حال بارگذاری...</p>}
      <div className="card h-[calc(3.25rem_+_10_*_2.75rem)] overflow-auto p-0">
        <table className="w-max min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-navy-900 text-white">
            <tr>
              {COLUMNS.map((column) => {
                const active = sortKey === column.key;
                return (
                  <th key={column.key} className="px-3 py-3 text-start">
                    <button type="button" className="inline-flex items-center gap-1" onClick={() => onSort(column.key)}>
                      {column.label}
                      <span className="text-[10px] opacity-70">{active ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </button>
                  </th>
                );
              })}
              <th className="px-3 py-3 text-start">روند</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} className="border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40">
                <td className="px-3 py-2.5">{row.rank.toLocaleString('fa-IR')}</td>
                <td className="whitespace-nowrap px-3 py-2.5 font-medium">
                  <Link href={`/shareholders/${row.id}`} className="hover:underline">{row.nameFa}</Link>
                </td>
                <td className="px-3 py-2.5">{row.stockCount.toLocaleString('fa-IR')}</td>
                <td className="px-3 py-2.5">{formatHemmat(row.hemmat)}</td>
                <td className="px-3 py-2.5">
                  <WeightSparkline
                    weights={row.spark ?? []}
                    label={row.nameFa}
                    caption="ارزش پرتفو"
                    formatValue={(n) => `${formatHemmat(n)} همت`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && !error && (
          <p className="p-6 text-sm text-navy-800/60">سهامدار عمده‌ای با این نام ذخیره نشده است.</p>
        )}
      </div>
    </div>
  );
}
