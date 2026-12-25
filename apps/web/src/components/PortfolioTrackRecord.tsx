'use client';

import { useEffect, useState } from 'react';
import { api, formatRial } from '@/lib/api';
import { formatShamsiDate } from '@/lib/shamsi-date';

type TrackRow = {
  key: string;
  labelFa: string;
  startAt: string;
  startValueRial: number;
  endValueRial: number;
  pnlRial: number;
  pnlPct: number | null;
  incomplete: boolean;
  missingFa?: string[];
};

function PnlText({ rial, pct }: { rial: number; pct: number | null }) {
  const tone = rial > 0 ? 'text-emerald-700' : rial < 0 ? 'text-red-700' : '';
  return (
    <span className={tone}>
      {formatRial(rial)}
      {pct != null && (
        <span className="ms-2 text-xs" dir="ltr">
          ({pct > 0 ? '+' : ''}
          {pct.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪)
        </span>
      )}
    </span>
  );
}

/** کارنامهٔ سبد: سود و زیان از روز تشکیل، سه ماه پیش و یک سال پیش */
export function PortfolioTrackRecord({ portfolioId }: { portfolioId: string }) {
  const [data, setData] = useState<{ noteFa: string; rows: TrackRow[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ noteFa: string; rows: TrackRow[] }>(`/portfolios/${portfolioId}/track-record`)
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [portfolioId]);

  if (error) return null;
  if (!data || !data.rows.length) return null;
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="text-lg font-semibold">کارنامه</h2>
        <p className="mt-1 text-sm leading-7 text-navy-800/60">{data.noteFa}</p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-navy-900/10">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="bg-navy-50/60 text-navy-800/55">
              <th className="px-3 py-2 text-start font-medium">بازه</th>
              <th className="px-3 py-2 text-start font-medium">از تاریخ</th>
              <th className="px-3 py-2 text-start font-medium">ارزش شروع</th>
              <th className="px-3 py-2 text-start font-medium">ارزش امروز</th>
              <th className="px-3 py-2 text-start font-medium">سود و زیان</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.key} className="border-t border-navy-900/5">
                <td className="px-3 py-2 font-medium">{row.labelFa}</td>
                <td className="whitespace-nowrap px-3 py-2">{formatShamsiDate(row.startAt, 'long')}</td>
                <td className="px-3 py-2">{formatRial(row.startValueRial)}</td>
                <td className="px-3 py-2">{formatRial(row.endValueRial)}</td>
                <td className="px-3 py-2">
                  <PnlText rial={row.pnlRial} pct={row.pnlPct} />
                  {row.incomplete && (
                    <span className="mt-1 block text-xs text-amber-700">
                      قیمت این‌ها در آن تاریخ در دیتابیس نیست
                      {row.missingFa?.length ? `: ${row.missingFa.join('، ')}` : ''}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type CodalEvent = {
  symbol: string;
  instrumentId: string;
  kind: string;
  kindFa: string;
  titleFa: string;
  publishedAtFa: string;
  tracingNo: number;
  url: string;
};

const KIND_CLASS: Record<string, string> = {
  assembly: 'bg-navy-900 text-white',
  capital: 'bg-gold-500/20 text-navy-900',
  dividend: 'bg-emerald-100 text-emerald-900',
  financial: 'bg-navy-50 text-navy-800',
};

/** رویدادهای کدال سهم‌های سبد: مجمع، افزایش سرمایه، سود نقدی و صورت مالی */
export function PortfolioCodalEvents({ portfolioId }: { portfolioId: string }) {
  const [data, setData] = useState<{ symbols: number; events: CodalEvent[]; errors: string[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  async function load() {
    setLoading(true);
    try {
      setData(await api(`/portfolios/${portfolioId}/codal-events`));
    } catch {
      setData({ symbols: 0, events: [], errors: ['خواندن اطلاعیه‌های کدال ناموفق بود.'] });
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">رویدادهای کدال سهم‌های سبد</h2>
          <p className="mt-1 text-sm text-navy-800/60">مجمع، افزایش سرمایه، سود نقدی و صورت مالی از اطلاعیه‌های کدال</p>
        </div>
        {!open && (
          <button
            type="button"
            className="btn-secondary"
            disabled={loading}
            onClick={() => {
              setOpen(true);
              void load();
            }}
          >
            نمایش رویدادها
          </button>
        )}
      </div>
      {open && loading && <p className="text-sm text-navy-800/60">در حال خواندن اطلاعیه‌ها؛ بار اول ممکن است کمی طول بکشد...</p>}
      {open && data && !loading && (
        <>
          {data.events.length === 0 ? (
            <p className="text-sm text-navy-800/55">
              {data.symbols === 0 ? 'سهم یا صندوقی در این سبد نیست.' : 'رویداد مهمی در اطلاعیه‌های اخیر پیدا نشد.'}
            </p>
          ) : (
            <ul className="divide-y divide-navy-900/5">
              {data.events.map((e) => (
                <li key={`${e.instrumentId}-${e.tracingNo}`} className="flex flex-wrap items-start gap-2 py-2 text-sm">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${KIND_CLASS[e.kind] ?? 'bg-navy-50'}`}>{e.kindFa}</span>
                  <span className="font-medium">{e.symbol}</span>
                  <a href={e.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 leading-6 text-navy-900 hover:underline">
                    {e.titleFa}
                  </a>
                  <span className="text-xs text-navy-800/50">{e.publishedAtFa}</span>
                </li>
              ))}
            </ul>
          )}
          {data.errors.length > 0 && <p className="text-xs text-amber-700">{data.errors.join(' · ')}</p>}
        </>
      )}
    </section>
  );
}
