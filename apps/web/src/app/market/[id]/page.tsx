'use client';

import Link from 'next/link';
import { MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ASSET_TYPE_LABELS_FA, AssetType } from '@sabadyar/shared';
import { api, formatNum, getToken, getUserRole, setUserRole, UserRole } from '@/lib/api';
import { OptionsTableRow, OptionsValueTable } from '@/components/OptionsValueTable';
import { CodalNotices } from '@/components/CodalNotices';
import { FinancialStatements } from '@/components/FinancialStatements';
import { OptionPayoffCalculator } from '@/components/OptionPayoffCalculator';
import { StockInsightPanel, type StockBoard } from '@/components/StockInsightPanel';
import { WeightSparkline } from '@/components/WeightSparkline';
import clsx from 'clsx';
import { formatShamsiDate } from '@/lib/shamsi-date';

type Bar = {
  tradeDate: string;
  lastPrice?: number | null;
  closePrice?: number | null;
  eps?: number | null;
  pe?: number | null;
  volume?: number | null;
};

type Instrument = {
  id: string;
  symbol: string;
  nameFa: string;
  assetType: string;
  insCode?: string | null;
  meta?: { unit?: string } | null;
  last: Bar | null;
  /** فقط برای اختیار معامله: مشخصات قرارداد برای ماشین‌حساب */
  option?: {
    side: 'CALL' | 'PUT';
    sideFa: string | null;
    strike: number;
    daysLeft: number | null;
    contractSize: number | null;
    underlyingSymbol: string | null;
    underlyingId: string | null;
    underlyingPrice: number | null;
  } | null;
};

type UnderlyingOptions = {
  symbol: string;
  spot: number | null;
  hasOptions: boolean;
  disclaimerFa: string;
  inflationPct: number | null;
  items: OptionsTableRow[];
};

type LiveEquivalent = {
  id: string;
  symbol: string;
  side: 'CALL' | 'PUT';
  sideFa: string;
  strike: number;
  daysLeft: number;
  premium: number;
  premiumSource: 'live' | 'stored';
  askVolume: number | null;
  effectivePrice: number;
  gapPct: number;
  costPerContract: number;
  noteFa: string;
};

type LiveOptions = {
  inSession: boolean;
  hasOptions: boolean;
  live: boolean;
  queue: 'buy' | 'sell' | null;
  spot: number | null;
  noteFa: string;
  disclaimerFa: string;
  checkedAt: string;
  items: LiveEquivalent[];
};

type FundHolder = {
  fundDefinitionId: string;
  fundNameFa: string;
  fundSymbol: string | null;
  fundInstrumentId: string | null;
  weightPct: number | null;
  amountRial: number | null;
  quantity: number | null;
  reportYear: number | null;
  reportMonthNum: number | null;
  /** وزن نماد در هر ماه گزارش‌شدهٔ صندوق، قدیمی به جدید */
  weights?: (number | null)[];
};

type StockHolder = {
  id: string;
  nameFa: string;
  percent: number;
  shares: number;
  changeShares: number | null;
  spark: number[];
};

type CompanyProfile = {
  applicable: boolean;
  activityFa: string | null;
  summaryFa: string | null;
  companyNameFa: string | null;
  sourceFa: string | null;
  fetchedAt: string | null;
  ok: boolean;
  messageFa: string | null;
};

/** در ساعت بازار، صف و قیمت اختیارها هر دقیقه دوباره خوانده می‌شود. */
const LIVE_REFRESH_MS = 60_000;

type QuoteKind = 'rial' | 'point' | 'usd';

const UNIT_FA: Record<QuoteKind, string> = {
  rial: 'ریال',
  point: 'واحد',
  usd: 'دلار',
};

function holderMove(change: number | null): string {
  if (change == null || change === 0) return 'بدون تغییر';
  return change > 0 ? `خرید ${formatNum(change)}` : `فروش ${formatNum(Math.abs(change))}`;
}

function holderTone(change: number | null): string {
  if (change == null || change === 0) return 'text-navy-800/55';
  return change > 0 ? 'text-emerald-700' : 'text-red-700';
}

function quoteKind(inst: Instrument): QuoteKind {
  if (inst.assetType !== 'INDEX') return 'rial';
  if (inst.meta?.unit === 'usd' || inst.symbol.endsWith('USD')) return 'usd';
  return 'point';
}

function formatQuote(n: number | null | undefined, kind: QuoteKind) {
  if (n == null || Number.isNaN(n)) return '—';
  const digits = kind === 'usd' ? 2 : 0;
  return new Intl.NumberFormat('fa-IR', {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(digits === 0 ? Math.round(n) : n);
}

type RangeKey = '5D' | '1M' | '6M' | 'YTD' | '1Y' | '5Y' | 'Max';

const RANGES: { key: RangeKey; label: string; days?: number }[] = [
  { key: '5D', label: '۵روز', days: 5 },
  { key: '1M', label: '۱ماه', days: 30 },
  { key: '6M', label: '۶ماه', days: 180 },
  { key: 'YTD', label: 'از اول سال' },
  { key: '1Y', label: '۱سال', days: 365 },
  { key: '5Y', label: '۵سال', days: 365 * 5 },
  { key: 'Max', label: 'همه' },
];

function priceOf(b: Bar) {
  return b.closePrice ?? b.lastPrice ?? 0;
}

function formatPct(n: number) {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;
}

function filterBars(bars: Bar[], range: RangeKey): Bar[] {
  if (!bars.length) return [];
  if (range === 'Max') return bars;
  const last = new Date(bars[bars.length - 1].tradeDate);
  if (range === 'YTD') {
    const start = new Date(last.getFullYear(), 0, 1);
    return bars.filter((b) => new Date(b.tradeDate) >= start);
  }
  const days = RANGES.find((r) => r.key === range)?.days ?? 30;
  const from = new Date(last);
  from.setDate(from.getDate() - days);
  return bars.filter((b) => new Date(b.tradeDate) >= from);
}

function InteractiveChart({
  bars,
  prevClose,
  formatValue,
}: {
  bars: Bar[];
  prevClose: number | null;
  formatValue: (n: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const prices = bars.map(priceOf).filter((p) => p > 0);
  if (prices.length < 2) {
    return (
      <p className="py-10 text-center text-sm text-navy-800/45">دادهٔ تاریخی کافی برای نمودار نیست.</p>
    );
  }

  const w = 720;
  const h = 220;
  const padL = 52;
  const padR = 88;
  const padT = 16;
  const padB = 28;
  const min = Math.min(...prices, prevClose && prevClose > 0 ? prevClose : prices[0]);
  const max = Math.max(...prices, prevClose && prevClose > 0 ? prevClose : prices[0]);
  const range = max - min || 1;

  const pts = prices.map((p, i) => {
    const x = padL + (i / (prices.length - 1)) * (w - padL - padR);
    const y = padT + (1 - (p - min) / range) * (h - padT - padB);
    return { x, y, p, i };
  });

  const line = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const area = `${pts[0].x},${h - padB} ${line} ${pts[pts.length - 1].x},${h - padB}`;

  const first = prices[0];
  const up = prices[prices.length - 1] >= first;
  const stroke = up ? '#15803d' : '#b91c1c';
  const fillId = up ? 'gUp' : 'gDown';

  const yTicks = [max, (max + min) / 2, min];
  const xLabelIdx = [0, Math.floor(prices.length / 2), prices.length - 1];

  const prevY =
    prevClose && prevClose > 0
      ? padT + (1 - (prevClose - min) / range) * (h - padT - padB)
      : null;

  function onMove(e: MouseEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * w;
    let best = 0;
    let bestDist = Infinity;
    pts.forEach((p, i) => {
      const d = Math.abs(p.x - x);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    setHover(best);
  }

  const hi = hover != null ? pts[hover] : null;
  const hiBar = hover != null ? bars[hover] : null;
  const hiPct = hi && first ? ((hi.p - first) / first) * 100 : 0;

  return (
    <div className="relative bg-transparent">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${w} ${h}`}
        className="mx-auto max-h-[14rem] w-full max-w-3xl touch-pan-y bg-transparent"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        role="img"
        aria-label="نمودار قیمت"
      >
        <defs>
          <linearGradient id="gUp" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#15803d" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#15803d" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="gDown" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#b91c1c" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#b91c1c" stopOpacity="0" />
          </linearGradient>
        </defs>

        {yTicks.map((t, i) => {
          const y = padT + (1 - (t - min) / range) * (h - padT - padB);
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="rgba(11,31,58,0.08)"
                strokeWidth={1}
              />
              <text x={padL - 8} y={y + 3.5} textAnchor="end" fill="rgba(11,31,58,0.4)" fontSize={10}>
                {formatValue(t)}
              </text>
            </g>
          );
        })}

        {prevY != null && (
          <g>
            <line
              x1={padL}
              y1={prevY}
              x2={w - padR}
              y2={prevY}
              stroke="rgba(11,31,58,0.28)"
              strokeWidth={1}
              strokeDasharray="4 4"
            />
            <text x={w - padR + 6} y={prevY + 3.5} fill="rgba(11,31,58,0.45)" fontSize={10}>
              پایانی قبل
            </text>
          </g>
        )}

        <polygon points={area} fill={`url(#${fillId})`} />
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={line}
        />

        {xLabelIdx.map((i) => (
          <text
            key={i}
            x={pts[i].x}
            y={h - 8}
            textAnchor="middle"
            fill="rgba(11,31,58,0.4)"
            fontSize={10}
          >
            {formatShamsiDate(bars[i].tradeDate, 'short')}
          </text>
        ))}

        {hi && hiBar && (
          <g>
            <line
              x1={hi.x}
              y1={padT}
              x2={hi.x}
              y2={h - padB}
              stroke="rgba(11,31,58,0.25)"
              strokeDasharray="3 3"
            />
            <circle cx={hi.x} cy={hi.y} r={4} fill={stroke} stroke="#fffef8" strokeWidth={2} />
            <foreignObject
              x={Math.min(Math.max(hi.x - 80, padL), w - padR - 160)}
              y={Math.max(hi.y - 42, 2)}
              width={160}
              height={36}
            >
              <div className="rounded-lg border border-navy-900/10 bg-white/90 px-2 py-1 text-center text-[11px] text-navy-900 shadow-sm backdrop-blur-sm">
                <span className="font-medium">{formatValue(hi.p)}</span>
                <span className={clsx('ms-1.5', hiPct >= 0 ? 'text-emerald-700' : 'text-red-700')}>
                  {formatPct(hiPct)}
                </span>
                <span className="ms-1.5 text-navy-800/45">
                  {formatShamsiDate(hiBar.tradeDate, 'short')}
                </span>
              </div>
            </foreignObject>
          </g>
        )}
      </svg>
    </div>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-navy-900/5 py-2.5">
      <span className="text-sm text-navy-800/50">{label}</span>
      <span className="text-sm font-medium text-navy-900">{value}</span>
    </div>
  );
}

export default function MarketInstrumentPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [inst, setInst] = useState<Instrument | null>(null);
  const [history, setHistory] = useState<Bar[]>([]);
  const [range, setRange] = useState<RangeKey>('1M');
  const [optionPack, setOptionPack] = useState<UnderlyingOptions | null>(null);
  const [liveOptions, setLiveOptions] = useState<LiveOptions | null>(null);
  const [fundHolders, setFundHolders] = useState<FundHolder[]>([]);
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [holders, setHolders] = useState<StockHolder[]>([]);
  const [board, setBoard] = useState<StockBoard | null>(null);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    Promise.all([
      api<Instrument>(`/market/instruments/${id}`),
      api<Bar[]>(`/market/instruments/${id}/history?limit=1500`),
    ])
      .then(([i, h]) => {
        setInst(i);
        setHistory(h);
      })
      .catch(() => router.replace('/market'));
    api<UnderlyingOptions>(`/market/instruments/${id}/options`)
      .then(setOptionPack)
      .catch(() => setOptionPack(null));
    api<{ items: FundHolder[] }>(`/market/instruments/${id}/funds`)
      .then((data) => setFundHolders(data.items))
      .catch(() => setFundHolders([]));
    api<{ items: StockHolder[] }>(`/market/instruments/${id}/shareholders`)
      .then((data) => setHolders(data.items))
      .catch(() => setHolders([]));
    api<StockBoard>(`/market/instruments/${id}/board`)
      .then(setBoard)
      .catch(() => setBoard(null));
    api<CompanyProfile>(`/market/instruments/${id}/profile`)
      .then(setProfile)
      .catch(() => setProfile(null));
    api<{ role?: UserRole }>('/users/me')
      .then((user) => {
        const admin = user.role === 'ADMIN' || getUserRole() === 'ADMIN';
        if (user.role) setUserRole(user.role);
        setIsAdmin(admin);
      })
      .catch(() => setIsAdmin(getUserRole() === 'ADMIN'));
  }, [id, router]);

  useEffect(() => {
    if (!getToken()) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      api<LiveOptions>(`/market/instruments/${id}/live-options`)
        .then((data) => {
          if (stopped) return;
          setLiveOptions(data);
          // بیرون از ساعت بازار یا برای سهم بدون اختیار، دیگر چیزی برای تازه‌کردن نیست.
          if (data.inSession && data.hasOptions) timer = setTimeout(load, LIVE_REFRESH_MS);
        })
        .catch(() => {
          if (!stopped) setLiveOptions(null);
        });
    };
    setLiveOptions(null);
    load();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  const visible =useMemo(() => filterBars(history, range), [history, range]);

  const stats = useMemo(() => {
    const prices = visible.map(priceOf).filter((p) => p > 0);
    const allYear = filterBars(history, '1Y').map(priceOf).filter((p) => p > 0);
    const last = inst?.last;
    const current = last?.lastPrice ?? last?.closePrice ?? prices[prices.length - 1] ?? null;
    const prev =
      history.length >= 2
        ? priceOf(history[history.length - 2])
        : last?.closePrice ?? null;
    const changePct =
      current != null && prev && prev > 0 ? ((current - prev) / prev) * 100 : null;
    return {
      current,
      prev,
      changePct,
      open: prices[0] ?? null,
      high: prices.length ? Math.max(...prices) : null,
      low: prices.length ? Math.min(...prices) : null,
      pe: last?.pe ?? null,
      eps: last?.eps ?? null,
      volume: last?.volume ?? null,
      high52: allYear.length ? Math.max(...allYear) : null,
      low52: allYear.length ? Math.min(...allYear) : null,
      asOf: last?.tradeDate ?? history[history.length - 1]?.tradeDate ?? null,
    };
  }, [visible, history, inst]);

  if (!inst) {
    return <p className="text-navy-800/60">در حال بارگذاری...</p>;
  }

  const kind = quoteKind(inst);
  const unitLabel = UNIT_FA[kind];
  const formatValue = (n: number | null | undefined) => formatQuote(n, kind);
  const up = (stats.changePct ?? 0) >= 0;
  const rangeLabel =
    visible.length >= 2
      ? `${formatShamsiDate(visible[0].tradeDate, 'short')} – ${formatShamsiDate(
          visible[visible.length - 1].tradeDate,
          'short',
        )}`
      : '';

  return (
    <div className="space-y-6 bg-transparent">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          className="btn-secondary text-sm"
          onClick={() => {
            // اگر صفحه مستقیم باز شده و صفحهٔ قبلی در تاریخچه نیست، به فهرست بازار می‌رود
            if (window.history.length > 1) router.back();
            else router.push(inst.assetType === 'OPTION' ? '/options' : '/market');
          }}
        >
          ← بازگشت به صفحهٔ قبل
        </button>
        <Link
          href={inst.assetType === 'OPTION' ? '/options' : '/market'}
          className="text-sm text-navy-800/50 transition hover:text-navy-900"
        >
          {inst.assetType === 'OPTION' ? 'بازار اختیار معامله' : 'بازار سهام تهران'}
        </Link>
      </div>

      <div>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-bold text-navy-900">{kind === 'usd' ? inst.nameFa : inst.symbol}</h1>
            {kind !== 'usd' && <p className="text-base leading-7 text-navy-800/60">{inst.nameFa}</p>}
          </div>
          <span className="mt-1 shrink-0 rounded-md bg-navy-900/5 px-2 py-0.5 text-xs text-navy-800/60">
            {ASSET_TYPE_LABELS_FA[inst.assetType as AssetType] ?? inst.assetType}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="text-3xl font-semibold tracking-tight text-navy-900 sm:text-4xl">
            {formatValue(stats.current)}
            <span className="ms-2 text-base font-normal text-navy-800/40">{unitLabel}</span>
          </div>
          {stats.changePct != null && (
            <span
              className={clsx(
                'rounded-full px-3 py-1 text-sm font-medium',
                up ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800',
              )}
            >
              {up ? '↑' : '↓'} {formatPct(Math.abs(stats.changePct))} امروز
            </span>
          )}
        </div>
        {stats.asOf && (
          <p className="mt-2 text-xs text-navy-800/45">
            به‌روزرسانی:{' '}
            {formatShamsiDate(stats.asOf)}
          </p>
        )}
      </div>

      {profile?.applicable && (
        <section className="card space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-navy-900">فعالیت شرکت</h2>
            {isAdmin && (
              <button
                type="button"
                className="btn-secondary !px-3 !py-1.5 text-xs"
                disabled={profileBusy}
                onClick={() => {
                  setProfileBusy(true);
                  api<CompanyProfile>(`/market/instruments/${id}/profile/refresh`, { method: 'POST' })
                    .then(setProfile)
                    .catch((e) =>
                      setProfile((prev) =>
                        prev
                          ? { ...prev, ok: false, messageFa: (e as Error).message || 'به‌روزرسانی ناموفق بود.' }
                          : prev,
                      ),
                    )
                    .finally(() => setProfileBusy(false));
                }}
              >
                {profileBusy ? 'در حال به‌روزرسانی...' : 'به‌روزرسانی اطلاعات شرکت'}
              </button>
            )}
          </div>
          {profile.activityFa && (
            <p className="text-sm leading-7 text-navy-900">
              <span className="text-navy-800/55">زمینهٔ فعالیت: </span>
              {profile.activityFa}
            </p>
          )}
          {profile.summaryFa && <p className="text-sm leading-7 text-navy-900">{profile.summaryFa}</p>}
          {!profile.ok && <p className="text-sm leading-7 text-red-800">{profile.messageFa}</p>}
          {profile.fetchedAt && (
            <p className="text-xs text-navy-800/45">
              {profile.sourceFa ? `${profile.sourceFa}. ` : ''}
              خوانده‌شده در {formatShamsiDate(profile.fetchedAt)}
            </p>
          )}
        </section>
      )}

      {inst.assetType !== 'OPTION' && <StockInsightPanel board={board} />}

      <div className="bg-transparent">
        <InteractiveChart
          bars={visible}
          prevClose={stats.prev}
          formatValue={(n) => formatQuote(n, kind)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-navy-900/10 pb-3">
        {rangeLabel && <span className="me-2 text-xs text-navy-800/40">{rangeLabel}</span>}
        {RANGES.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => setRange(r.key)}
            className={clsx(
              'rounded-full px-3 py-1 text-xs font-medium transition',
              range === r.key
                ? 'bg-navy-900 text-white'
                : 'text-navy-800/55 hover:bg-navy-900/5 hover:text-navy-900',
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className={clsx('grid gap-x-10 gap-y-1', kind === 'rial' ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        <div>
          <StatRow label="باز" value={formatValue(stats.open)} />
          <StatRow label="بیشینه" value={formatValue(stats.high)} />
          <StatRow label="کمینه" value={formatValue(stats.low)} />
        </div>
        {kind === 'rial' && (
          <div>
            <StatRow label="حجم" value={formatNum(stats.volume)} />
            <StatRow label="P/E" value={formatNum(stats.pe)} />
            <StatRow label="EPS" value={formatNum(stats.eps)} />
          </div>
        )}
        <div>
          <StatRow label="بیشینه ۵۲ هفته" value={formatValue(stats.high52)} />
          <StatRow label="کمینه ۵۲ هفته" value={formatValue(stats.low52)} />
          <StatRow label="پایانی قبل" value={formatValue(stats.prev)} />
        </div>
      </div>

      {inst.assetType === 'OPTION' && inst.option && (
        <section className="card space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-navy-800/70">
            <span>{inst.option.sideFa ?? (inst.option.side === 'CALL' ? 'اختیار خرید' : 'اختیار فروش')}</span>
            <span>اعمال {formatNum(inst.option.strike)}</span>
            {inst.option.daysLeft != null && (
              <span>{Math.max(0, Math.round(inst.option.daysLeft)).toLocaleString('fa-IR')} روز تا سررسید</span>
            )}
            {inst.option.contractSize != null && <span>اندازهٔ قرارداد {formatNum(inst.option.contractSize)}</span>}
            {inst.option.underlyingSymbol &&
              (inst.option.underlyingId ? (
                <Link href={`/market/${inst.option.underlyingId}`} className="text-gold-700 hover:underline">
                  دارایی پایه: {inst.option.underlyingSymbol}
                </Link>
              ) : (
                <span>دارایی پایه: {inst.option.underlyingSymbol}</span>
              ))}
          </div>
          <OptionPayoffCalculator
            key={inst.id}
            embedded
            initial={{
              symbol: inst.symbol,
              underlying: inst.option.underlyingSymbol,
              side: inst.option.side,
              strike: inst.option.strike,
              premium: stats.current != null && stats.current > 0 ? stats.current : null,
              spot: inst.option.underlyingPrice,
              size: inst.option.contractSize,
            }}
          />
        </section>
      )}

      {liveOptions?.inSession && liveOptions.hasOptions && (
        <section className="space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-navy-900">فرصت‌های زنده با اختیار معامله</h2>
              <span
                className={clsx(
                  'rounded-full px-3 py-1 text-xs font-medium',
                  !liveOptions.live
                    ? 'bg-navy-900/5 text-navy-800/60'
                    : liveOptions.queue === 'buy'
                      ? 'bg-emerald-50 text-emerald-800'
                      : liveOptions.queue === 'sell'
                        ? 'bg-red-50 text-red-800'
                        : 'bg-navy-900/5 text-navy-800/70',
                )}
              >
                {!liveOptions.live
                  ? 'وضعیت صف نامشخص'
                  : liveOptions.queue === 'buy'
                    ? 'صف خرید'
                    : liveOptions.queue === 'sell'
                      ? 'صف فروش'
                      : 'بدون صف'}
              </span>
            </div>
            <p className="mt-2 text-sm text-navy-800/70">{liveOptions.noteFa}</p>
            <p className="mt-1 text-xs text-navy-800/45">
              قیمت سهم: {formatNum(liveOptions.spot)} ریال · آخرین بررسی:{' '}
              {new Date(liveOptions.checkedAt).toLocaleTimeString('fa-IR', {
                timeZone: 'Asia/Tehran',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </div>
          {liveOptions.items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr className="border-b border-navy-900/10 text-right text-xs text-navy-800/50">
                    <th className="px-2 py-2 font-medium">نماد</th>
                    <th className="px-2 py-2 font-medium">نوع</th>
                    <th className="px-2 py-2 font-medium">قیمت اعمال</th>
                    <th className="px-2 py-2 font-medium">قیمت اختیار</th>
                    <th className="px-2 py-2 font-medium">روز مانده</th>
                    <th
                      className="px-2 py-2 font-medium"
                      title="اختیار خرید: اعمال + قیمت اختیار. اختیار فروش: قیمت سهم + قیمت اختیار."
                    >
                      قیمت تمام‌شده
                    </th>
                    <th
                      className="px-2 py-2 font-medium"
                      title="اختیار خرید: (قیمت سهم − قیمت تمام‌شده) ÷ قیمت سهم. اختیار فروش: (اعمال − قیمت تمام‌شده) ÷ اعمال. مثبت یعنی در سود."
                    >
                      درصد تفاوت
                    </th>
                    <th className="px-2 py-2 font-medium">هزینهٔ هر قرارداد</th>
                  </tr>
                </thead>
                <tbody>
                  {liveOptions.items.map((row) => (
                    <tr key={row.id} className="border-b border-navy-900/5 align-top">
                      <td className="px-2 py-2.5">
                        <Link href={`/market/${row.id}`} className="font-medium text-navy-900 hover:underline">
                          {row.symbol}
                        </Link>
                        <p className="mt-1 max-w-xs text-xs leading-5 text-navy-800/55">{row.noteFa}</p>
                      </td>
                      <td
                        className={clsx(
                          'px-2 py-2.5',
                          row.side === 'CALL' ? 'text-emerald-700' : 'text-red-700',
                        )}
                      >
                        {row.sideFa}
                      </td>
                      <td className="px-2 py-2.5">{formatNum(row.strike)}</td>
                      <td className="px-2 py-2.5">
                        {formatNum(row.premium)}
                        <span className="block text-xs text-navy-800/45">
                          {row.premiumSource === 'live'
                            ? `عرضهٔ الان${row.askVolume != null ? ` · ${formatNum(row.askVolume)} قرارداد` : ''}`
                            : 'قیمت ذخیره‌شده'}
                        </span>
                      </td>
                      <td className="px-2 py-2.5">{formatNum(row.daysLeft)}</td>
                      <td className="px-2 py-2.5">{formatNum(row.effectivePrice)}</td>
                      <td className="px-2 py-2.5">{formatPct(-row.gapPct)}</td>
                      <td className="px-2 py-2.5">{formatNum(row.costPerContract)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-navy-800/60">
              الان اختیار نزدیک سررسیدی که قیمت تمام‌شده‌اش نزدیک قیمت سهم باشد و فروشنده داشته باشد پیدا نشد.
            </p>
          )}
          {liveOptions.disclaimerFa && (
            <p className="text-sm text-navy-800/60">{liveOptions.disclaimerFa}</p>
          )}
        </section>
      )}

      <section>
        <h2 className="text-base font-semibold text-navy-900">خلاصه معاملات بازه</h2>
        <ul className="mt-3 list-disc space-y-2 pe-5 text-sm text-navy-800/70">
          <li>
            دامنه: {formatValue(stats.low)} – {formatValue(stats.high)} {unitLabel}
          </li>
          {stats.changePct != null && (
            <li>تغییر نسبت به روز قبل: {formatPct(stats.changePct)}</li>
          )}
          <li>تعداد روزهای نمودار: {visible.length.toLocaleString('fa-IR')}</li>
        </ul>
      </section>

      {optionPack?.hasOptions && (
        <section className="space-y-4">
          <h2 className="text-base font-semibold text-navy-900">اختیار معامله این سهم</h2>
          <OptionsValueTable items={optionPack.items} compact />
        </section>
      )}

      {fundHolders.length > 0 && (
        <section className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-navy-900">صندوق‌هایی که این نماد را دارند</h2>
            <p className="mt-2 text-sm text-navy-800/70">
              از آخرین گزارش ماهانهٔ ثبت‌شدهٔ هر صندوق. «سهم از صندوق» یعنی چند درصد دارایی آن صندوق همین نماد است.
              «روند» همان نمودار وزن این نماد در گزارش‌های ماهانهٔ صندوق است (ماه اول راست، آخرین ماه چپ).
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-navy-900/10 text-right text-xs text-navy-800/50">
                  <th className="px-2 py-2 font-medium">صندوق</th>
                  <th className="px-2 py-2 text-center font-medium">روند</th>
                  <th className="px-2 py-2 font-medium">سهم از صندوق</th>
                  <th className="px-2 py-2 font-medium">ارزش (ریال)</th>
                  <th className="px-2 py-2 font-medium">تعداد</th>
                  <th className="px-2 py-2 font-medium">گزارش</th>
                </tr>
              </thead>
              <tbody>
                {fundHolders.map((row) => (
                  <tr key={row.fundDefinitionId} className="border-b border-navy-900/5">
                    <td className="px-2 py-2.5">
                      {row.fundInstrumentId ? (
                        <Link
                          href={`/market/${row.fundInstrumentId}`}
                          className="font-medium text-navy-900 hover:underline"
                        >
                          {row.fundNameFa}
                        </Link>
                      ) : (
                        <span className="font-medium text-navy-900">{row.fundNameFa}</span>
                      )}
                      {row.fundSymbol && (
                        <span className="ms-2 text-xs text-navy-800/45">{row.fundSymbol}</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5">
                      <WeightSparkline weights={row.weights ?? []} label={row.fundNameFa} />
                    </td>
                    <td className="px-2 py-2.5">
                      {row.weightPct != null
                        ? `${row.weightPct.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`
                        : '—'}
                    </td>
                    <td className="px-2 py-2.5">{formatNum(row.amountRial)}</td>
                    <td className="px-2 py-2.5">{formatNum(row.quantity)}</td>
                    <td className="px-2 py-2.5 text-navy-800/60">
                      {row.reportYear != null && row.reportMonthNum != null
                        ? `${row.reportYear.toLocaleString('fa-IR', { useGrouping: false })}/${row.reportMonthNum.toLocaleString('fa-IR', { minimumIntegerDigits: 2 })}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {inst.assetType === 'STOCK' && (
        <section className="space-y-2">
          <h2 className="text-base font-bold text-navy-900">سهامداران عمده</h2>
          <div className="card overflow-auto p-0">
            <table className="w-max min-w-full text-sm">
              <thead className="bg-navy-900 text-white">
                <tr>
                  <th className="px-3 py-3 text-start">سهامدار</th>
                  <th className="px-3 py-3 text-start">درصد</th>
                  <th className="px-3 py-3 text-start">تعداد سهم</th>
                  <th className="px-3 py-3 text-start">آخرین تغییر</th>
                  <th className="px-3 py-3 text-start">روند</th>
                </tr>
              </thead>
              <tbody>
                {holders.map((row) => (
                  <tr key={row.id} className="border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40">
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <Link href={`/shareholders/${row.id}`} className="hover:underline">{row.nameFa}</Link>
                    </td>
                    <td className="px-3 py-2.5">{formatNum(row.percent)}٪</td>
                    <td className="px-3 py-2.5" dir="ltr">{formatNum(row.shares)}</td>
                    <td className={`px-3 py-2.5 ${holderTone(row.changeShares)}`}>{holderMove(row.changeShares)}</td>
                    <td className="px-3 py-2.5">
                      <WeightSparkline weights={row.spark} label={row.nameFa} caption="مالکیت" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {holders.length === 0 && (
              <p className="p-6 text-sm text-navy-800/60">سهامداران عمده هنوز در به‌روزرسانی بازار ذخیره نشده‌اند.</p>
            )}
          </div>
        </section>
      )}

      <CodalNotices instrumentId={id} />

      {inst.assetType === 'STOCK' && <FinancialStatements instrumentId={id} />}
    </div>
  );
}
