'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, getToken } from '@/lib/api';

type Holder = {
  id: string;
  nameFa: string;
  stockCount: number;
  buyerCount: number;
  sellerCount: number;
};

export default function ShareholdersPage() {
  const router = useRouter();
  const [items, setItems] = useState<Holder[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    api<{ items: Holder[] }>('/market/shareholders')
      .then((data) => setItems(data.items))
      .catch((e) => setError((e as Error).message));
  }, [router]);

  const shown = useMemo(() => {
    const text = query.trim();
    if (!text) return items;
    return items.filter((row) => row.nameFa.includes(text));
  }, [items, query]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-navy-900">سهامداران عمده</h1>
        <p className="mt-1 max-w-3xl text-sm leading-7 text-navy-800/70">
          این فهرست همراه به‌روزرسانی روزانهٔ بازار تهران از بورس خوانده می‌شود. با کلیک روی هر نام، سهم‌هایی که دارد و روند خرید یا فروشش دیده می‌شود.
        </p>
      </div>
      <input
        className="input max-w-sm"
        placeholder="نام سهامدار"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p className="rounded-lg bg-red-50 px-3 py-3 text-sm text-red-800">{error}</p>}
      <div className="card max-h-[calc(6.5rem+10*2.75rem)] overflow-auto p-0">
        <table className="w-max min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-navy-900 text-white">
            <tr>
              <th className="px-3 py-3 text-start">سهامدار</th>
              <th className="px-3 py-3 text-start">تعداد سهم</th>
              <th className="px-3 py-3 text-start">خریدار در</th>
              <th className="px-3 py-3 text-start">فروشنده در</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} className="border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40">
                <td className="whitespace-nowrap px-3 py-2.5 font-medium">
                  <Link href={`/shareholders/${row.id}`} className="hover:underline">{row.nameFa}</Link>
                </td>
                <td className="px-3 py-2.5">{row.stockCount.toLocaleString('fa-IR')}</td>
                <td className="px-3 py-2.5 text-emerald-700">{row.buyerCount.toLocaleString('fa-IR')}</td>
                <td className="px-3 py-2.5 text-red-700">{row.sellerCount.toLocaleString('fa-IR')}</td>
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
