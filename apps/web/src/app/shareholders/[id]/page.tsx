'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api, formatNum, getToken } from '@/lib/api';
import { WeightSparkline } from '@/components/WeightSparkline';

type StockRow = {
  instrumentId: string;
  symbol: string;
  nameFa: string;
  percent: number;
  portfolioPct: number;
  changeShares: number | null;
  spark: number[];
};

export default function ShareholderPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [nameFa, setNameFa] = useState('');
  const [stocks, setStocks] = useState<StockRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    api<{ nameFa: string; stocks: StockRow[] }>(`/market/shareholders/${id}`)
      .then((data) => {
        setNameFa(data.nameFa);
        setStocks(data.stocks);
      })
      .catch((e) => setError((e as Error).message));
  }, [id, router]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/shareholders" className="text-sm text-navy-800/60 hover:text-navy-900">
          ← سهامداران عمده
        </Link>
        <h1 className="text-xl font-bold text-navy-900">{nameFa || 'سهامدار'}</h1>
      </div>
      <p className="max-w-3xl text-sm leading-7 text-navy-800/70">
        «از پرتفوی» سهم ارزش روزِ هر نماد از همهٔ سهم‌های این سهامدار است. نمودار، درصد مالکیت در گزارش‌های ذخیره‌شده است؛ صعود یعنی خریدار و نزول یعنی فروشنده.
      </p>
      {error && <p className="rounded-lg bg-red-50 px-3 py-3 text-sm text-red-800">{error}</p>}
      <div className="card max-h-[calc(3.25rem+10*2.75rem)] overflow-auto p-0">
        <table className="w-max min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-navy-900 text-white">
            <tr>
              <th className="px-3 py-3 text-start">نماد</th>
              <th className="px-3 py-3 text-start">شرکت</th>
              <th className="px-3 py-3 text-start">درصد مالکیت</th>
              <th className="px-3 py-3 text-start">از پرتفوی</th>
              <th className="px-3 py-3 text-start">آخرین تغییر</th>
              <th className="px-3 py-3 text-start">روند</th>
            </tr>
          </thead>
          <tbody>
            {stocks.map((row) => (
              <tr key={row.instrumentId} className="border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40">
                <td className="whitespace-nowrap px-3 py-2.5 font-medium">
                  <Link href={`/market/${row.instrumentId}`} className="hover:underline">{row.symbol}</Link>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">{row.nameFa}</td>
                <td className="px-3 py-2.5">{formatNum(row.percent)}٪</td>
                <td className="px-3 py-2.5">{formatNum(row.portfolioPct)}٪</td>
                <td className={`whitespace-nowrap px-3 py-2.5 ${moveTone(row.changeShares)}`}>{moveText(row.changeShares)}</td>
                <td className="px-3 py-2.5">
                  <WeightSparkline weights={row.spark} label={row.symbol} caption="مالکیت" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {stocks.length === 0 && !error && <p className="p-6 text-sm text-navy-800/60">سهمی برای این سهامدار ذخیره نشده است.</p>}
      </div>
    </div>
  );
}

function moveText(change: number | null): string {
  if (change == null || change === 0) return 'بدون تغییر';
  return change > 0 ? `خرید ${formatNum(change)}` : `فروش ${formatNum(Math.abs(change))}`;
}

function moveTone(change: number | null): string {
  if (change == null || change === 0) return 'text-navy-800/55';
  return change > 0 ? 'text-emerald-700' : 'text-red-700';
}
