'use client';

import { useState } from 'react';
import { formatNum } from '@/lib/api';

export type StockBoard = {
  supported: boolean;
  asOf?: string | null;
  day?: {
    open: number | null;
    high: number | null;
    low: number | null;
    last: number | null;
    close: number | null;
    yesterday: number | null;
    volume: number | null;
    valueRial: number | null;
    trades: number | null;
  };
  snap?: {
    shares: number | null;
    estimatedEps: number | null;
    epsValue: number | null;
    sectorPe: number | null;
    sectorFa: string | null;
    minYear: number | null;
    maxYear: number | null;
    avgMonthVolume: number | null;
    priceMinAllowed: number | null;
    priceMaxAllowed: number | null;
  } | null;
  marketCapRial?: number | null;
  forwardPe?: number | null;
  boardEps?: number | null;
  boardPe?: number | null;
  returns?: Array<{ labelFa: string; pct: number | null }>;
  volumeSeries?: Array<{ tradeDate: string; volume: number | null; close: number | null }>;
  clientType?: {
    buyIVolume: number | null;
    buyNVolume: number | null;
    sellIVolume: number | null;
    sellNVolume: number | null;
    realFlowRial: number | null;
    buyPower: number | null;
  } | null;
  flowSeries?: Array<{ tradeDate: string; realFlowRial: number | null }>;
  monthly?: Array<{ year: number; month: number; salesMillionRial: number | null }>;
  quarterly?: Array<{
    periodEndFa: string | null;
    revenue: number | null;
    netProfit: number | null;
    operatingCashFlow: number | null;
  }>;
  latestRatios?: {
    currentRatio: number | null;
    roe: number | null;
    roa: number | null;
    grossMargin: number | null;
    netMargin: number | null;
    debtToEquity: number | null;
  } | null;
};

const TABS = [
  { id: 'price', label: 'قیمت و معاملات' },
  { id: 'month', label: 'داده‌های ماهانه' },
  { id: 'quarter', label: 'داده‌های فصلی' },
  { id: 'ratios', label: 'نسبت‌ها' },
  { id: 'flow', label: 'جریان پول' },
] as const;

function dash(n: number | null | undefined, digits = 0) {
  if (n == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('fa-IR', { maximumFractionDigits: digits });
}

function hemt(rial: number | null | undefined) {
  if (rial == null || !Number.isFinite(rial)) return '—';
  return `${(rial / 1e13).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} همت`;
}

function Bars({
  values,
  labels,
  tone = 'navy',
}: {
  values: Array<number | null>;
  labels: string[];
  tone?: 'navy' | 'green' | 'flow';
}) {
  const nums = values.map((v) => (v != null && Number.isFinite(v) ? v : 0));
  const max = Math.max(1, ...nums.map((v) => Math.abs(v)));
  const w = 640;
  const h = 160;
  const gap = 4;
  const bw = Math.max(4, (w - gap * nums.length) / Math.max(1, nums.length));
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img">
      {nums.map((v, i) => {
        const bh = (Math.abs(v) / max) * (h - 28);
        const x = i * (bw + gap);
        const y = v >= 0 ? h - 20 - bh : h - 20;
        const fill = tone === 'flow' ? (v >= 0 ? '#047857' : '#b91c1c') : tone === 'green' ? '#047857' : '#0b1f3a';
        return <rect key={labels[i] ?? i} x={x} y={y} width={bw} height={Math.max(1, bh)} fill={fill} opacity={0.85} />;
      })}
    </svg>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-navy-900/10 bg-white px-3 py-2">
      <div className="text-xs text-navy-800/55">{label}</div>
      <div className="mt-1 text-sm font-semibold text-navy-900">{value}</div>
    </div>
  );
}

export function StockInsightPanel({ board }: { board: StockBoard | null }) {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('price');
  if (!board?.supported || !board.day) return null;
  const day = board.day;
  const snap = board.snap;

  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="ارزش بازار" value={hemt(board.marketCapRial)} />
        <Stat label="EPS تابلو" value={dash(board.boardEps)} />
        <Stat label="P/E تابلو" value={dash(board.boardPe, 1)} />
        <Stat label="EPS فوروارد" value={dash(snap?.estimatedEps)} />
        <Stat label="P/E فوروارد" value={dash(board.forwardPe, 1)} />
        <Stat label="P/E گروه" value={dash(snap?.sectorPe, 1)} />
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rounded-full px-3 py-1.5 text-sm ${tab === item.id ? 'bg-navy-900 text-white' : 'bg-navy-50 text-navy-800'}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'price' && (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            <Stat label="باز" value={dash(day.open)} />
            <Stat label="بیشترین" value={dash(day.high)} />
            <Stat label="کمترین" value={dash(day.low)} />
            <Stat label="آخرین معامله" value={dash(day.last)} />
            <Stat label="قیمت پایانی" value={dash(day.close)} />
            <Stat label="قیمت دیروز" value={dash(day.yesterday)} />
            <Stat label="حجم" value={dash(day.volume)} />
            <Stat label="ارزش معاملات" value={day.valueRial != null ? `${dash(day.valueRial / 1e10, 1)} میلیارد تومان` : '—'} />
            <Stat label="تعداد معاملات" value={dash(day.trades)} />
            <Stat label="تعداد سهام" value={dash(snap?.shares)} />
            <Stat
              label="بازه ۱۲ ماهه"
              value={snap?.minYear != null && snap?.maxYear != null ? `${dash(snap.minYear)} تا ${dash(snap.maxYear)}` : '—'}
            />
            <Stat
              label="دامنه مجاز"
              value={
                snap?.priceMinAllowed != null && snap?.priceMaxAllowed != null
                  ? `${dash(snap.priceMinAllowed)} تا ${dash(snap.priceMaxAllowed)}`
                  : '—'
              }
            />
          </div>
          {snap?.sectorFa && <p className="text-sm text-navy-800/70">صنعت: {snap.sectorFa}</p>}
          <div>
            <h3 className="mb-2 text-sm font-semibold">بازده دوره‌ای</h3>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {(board.returns ?? []).map((row) => (
                <div key={row.labelFa} className="rounded-xl bg-navy-50 px-2 py-2 text-center">
                  <div className="text-xs text-navy-800/55">{row.labelFa}</div>
                  <div className={`mt-1 text-sm font-semibold ${row.pct == null ? '' : row.pct >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                    {row.pct == null ? '—' : `${row.pct.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪`}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {(board.volumeSeries?.length ?? 0) > 1 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold">حجم معاملات</h3>
              <Bars
                values={(board.volumeSeries ?? []).map((row) => row.volume)}
                labels={(board.volumeSeries ?? []).map((row) => row.tradeDate)}
              />
            </div>
          )}
        </div>
      )}

      {tab === 'month' && (
        <div className="space-y-3">
          <p className="text-sm text-navy-800/65">فروش ماهانه از گزارش فعالیت ماهانهٔ کدال است. مبلغ به میلیون ریال.</p>
          {(board.monthly?.length ?? 0) === 0 ? (
            <p className="text-sm text-navy-800/60">هنوز گزارش ماهانه‌ای برای این نماد ذخیره نشده است.</p>
          ) : (
            <>
              <Bars
                tone="green"
                values={(board.monthly ?? []).map((row) => row.salesMillionRial)}
                labels={(board.monthly ?? []).map((row) => `${row.year}/${row.month}`)}
              />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-navy-900/10 text-right text-xs text-navy-800/50">
                      <th className="py-2 font-medium">ماه</th>
                      <th className="py-2 font-medium">فروش</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...(board.monthly ?? [])].reverse().map((row) => (
                      <tr key={`${row.year}-${row.month}`} className="border-b border-navy-900/5">
                        <td className="py-2">
                          {row.year.toLocaleString('fa-IR', { useGrouping: false })}/
                          {row.month.toLocaleString('fa-IR', { minimumIntegerDigits: 2 })}
                        </td>
                        <td className="py-2">{row.salesMillionRial == null ? '—' : `${formatNum(Math.round(row.salesMillionRial))} میلیون ریال`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'quarter' && (
        <div className="space-y-3">
          <p className="text-sm text-navy-800/65">
            فروش، سود خالص و جریان نقد عملیاتی از صورت‌های مالی ثبت‌شده است. ارقام به میلیون ریال. تحلیل هوش مصنوعی همان صورت‌ها پایین صفحه می‌ماند.
          </p>
          {(board.quarterly?.length ?? 0) === 0 ? (
            <p className="text-sm text-navy-800/60">صورت مالی تحلیل‌شده‌ای برای نمودار فصلی نیست.</p>
          ) : (
            <>
              <h3 className="text-sm font-semibold">فروش</h3>
              <Bars values={(board.quarterly ?? []).map((row) => row.revenue)} labels={(board.quarterly ?? []).map((row) => row.periodEndFa ?? '')} />
              <h3 className="text-sm font-semibold">سود خالص</h3>
              <Bars
                tone="green"
                values={(board.quarterly ?? []).map((row) => row.netProfit)}
                labels={(board.quarterly ?? []).map((row) => row.periodEndFa ?? '')}
              />
              <h3 className="text-sm font-semibold">جریان نقد عملیاتی</h3>
              <Bars
                values={(board.quarterly ?? []).map((row) => row.operatingCashFlow)}
                labels={(board.quarterly ?? []).map((row) => row.periodEndFa ?? '')}
              />
            </>
          )}
        </div>
      )}

      {tab === 'ratios' && (
        <div className="grid gap-2 sm:grid-cols-3">
          <Stat label="نسبت جاری" value={dash(board.latestRatios?.currentRatio, 2)} />
          <Stat label="بازده حقوق صاحبان سهام" value={board.latestRatios?.roe == null ? '—' : `${dash(board.latestRatios.roe, 1)}٪`} />
          <Stat label="بازده دارایی" value={board.latestRatios?.roa == null ? '—' : `${dash(board.latestRatios.roa, 1)}٪`} />
          <Stat label="حاشیه سود ناخالص" value={board.latestRatios?.grossMargin == null ? '—' : `${dash(board.latestRatios.grossMargin, 1)}٪`} />
          <Stat label="حاشیه سود خالص" value={board.latestRatios?.netMargin == null ? '—' : `${dash(board.latestRatios.netMargin, 1)}٪`} />
          <Stat label="بدهی به حقوق صاحبان سهام" value={dash(board.latestRatios?.debtToEquity, 2)} />
          {!board.latestRatios && <p className="text-sm text-navy-800/60 sm:col-span-3">نسبت‌ها بعد از تحلیل صورت مالی همین سهم می‌آیند.</p>}
        </div>
      )}

      {tab === 'flow' && (
        <div className="space-y-3">
          {board.clientType ? (
            <div className="grid gap-2 sm:grid-cols-3">
              <Stat label="خرید حقیقی" value={dash(board.clientType.buyIVolume)} />
              <Stat label="فروش حقیقی" value={dash(board.clientType.sellIVolume)} />
              <Stat label="خرید حقوقی" value={dash(board.clientType.buyNVolume)} />
              <Stat label="فروش حقوقی" value={dash(board.clientType.sellNVolume)} />
              <Stat
                label="ورود پول حقیقی"
                value={board.clientType.realFlowRial == null ? '—' : `${dash(board.clientType.realFlowRial / 1e10, 1)} میلیارد تومان`}
              />
              <Stat label="قدرت خریدار حقیقی" value={dash(board.clientType.buyPower, 2)} />
            </div>
          ) : (
            <p className="text-sm text-navy-800/60">دادهٔ حقیقی و حقوقی هنوز ذخیره نشده است.</p>
          )}
          {(board.flowSeries?.length ?? 0) > 1 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold">ورود و خروج پول حقیقی</h3>
              <Bars
                tone="flow"
                values={(board.flowSeries ?? []).map((row) => row.realFlowRial)}
                labels={(board.flowSeries ?? []).map((row) => row.tradeDate)}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
