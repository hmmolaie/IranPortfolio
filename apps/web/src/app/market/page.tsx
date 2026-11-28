'use client';

import { useEffect, useRef, useState } from 'react';
import { api, formatNum, getToken, getUserRole, setUserRole, UserRole } from '@/lib/api';
import { formatPct, formatTimes } from '@/components/FinancialStatements';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { WaitingOverlay } from '@/components/WaitingOverlay';
import { TehranMarketChat } from '@/components/TehranMarketChat';
import { formatShamsiDateTime } from '@/lib/shamsi-date';

type Quote = {
  id: string;
  symbol: string;
  nameFa: string;
  assetType: string;
  optionSideFa?: string | null;
  underlyingSymbol?: string | null;
  strike?: number | null;
  last: {
    lastPrice?: number | null;
    closePrice?: number | null;
    eps?: number | null;
    pe?: number | null;
    tradeDate?: string;
  } | null;
  fundamentals: {
    fpe: number | null;
    pb: number | null;
    roe: number | null;
    profitGrowth: number | null;
    netMargin: number | null;
    currentRatio: number | null;
    debtToEquity: number | null;
  };
};

type SortKey =
  | 'symbol'
  | 'name'
  | 'close'
  | 'eps'
  | 'pe'
  | 'fpe'
  | 'pb'
  | 'roe'
  | 'profitGrowth'
  | 'netMargin'
  | 'currentRatio'
  | 'debtToEquity';

type ColumnKind = 'text' | 'num' | 'times' | 'times2' | 'pct';

const COLUMNS: Array<{ key: SortKey; label: string; kind: ColumnKind }> = [
  { key: 'symbol', label: 'نماد', kind: 'text' },
  { key: 'name', label: 'نام', kind: 'text' },
  { key: 'close', label: 'پایانی', kind: 'num' },
  { key: 'eps', label: 'EPS', kind: 'num' },
  { key: 'pe', label: 'P/E', kind: 'num' },
  { key: 'fpe', label: 'P/E بنیادی', kind: 'times' },
  { key: 'pb', label: 'P/B', kind: 'times' },
  { key: 'roe', label: 'ROE', kind: 'pct' },
  { key: 'profitGrowth', label: 'رشد سود', kind: 'pct' },
  { key: 'netMargin', label: 'حاشیهٔ سود خالص', kind: 'pct' },
  { key: 'currentRatio', label: 'نسبت جاری', kind: 'times2' },
  { key: 'debtToEquity', label: 'بدهی به حقوق مالکانه', kind: 'times2' },
];

const EMPTY_FILTERS: Record<SortKey, string> = {
  symbol: '',
  name: '',
  close: '',
  eps: '',
  pe: '',
  fpe: '',
  pb: '',
  roe: '',
  profitGrowth: '',
  netMargin: '',
  currentRatio: '',
  debtToEquity: '',
};

function cellValue(row: Quote, key: SortKey): string {
  const fund = row.fundamentals;
  const missing = '-';
  if (key === 'symbol') return row.symbol;
  if (key === 'name') return row.nameFa;
  if (key === 'close') return formatNum(row.last?.closePrice);
  if (key === 'eps') return formatNum(row.last?.eps);
  if (key === 'pe') return formatNum(row.last?.pe);
  if (!fund) return missing;
  if (key === 'fpe') return fund.fpe == null ? missing : formatTimes(fund.fpe);
  if (key === 'pb') return fund.pb == null ? missing : formatTimes(fund.pb);
  if (key === 'roe') return fund.roe == null ? missing : formatPct(fund.roe);
  if (key === 'profitGrowth') return fund.profitGrowth == null ? missing : formatPct(fund.profitGrowth);
  if (key === 'netMargin') return fund.netMargin == null ? missing : formatPct(fund.netMargin);
  if (key === 'currentRatio') return fund.currentRatio == null ? missing : formatTimes(fund.currentRatio, 2);
  return fund.debtToEquity == null ? missing : formatTimes(fund.debtToEquity, 2);
}

type QuotesPage = {
  items: Quote[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  updatedAt?: string | null;
};

type IngestResult = {
  started?: boolean;
  messageFa?: string;
  upserted?: number;
  tradeDate?: string;
  source?: string;
  dayCount?: number;
  days?: Array<{ tradeDate: string; upserted: number }>;
};

type MarketIndex = {
  id: string | null;
  key: 'total' | 'equalWeight' | 'totalUsd' | 'equalWeightUsd' | string;
  nameFa: string;
  unit?: 'point' | 'usd';
  lastValue: number | null;
  changePct: number | null;
  history: Array<{ tradeDate: string; value: number }>;
};

const PAGE_SIZE = 20;

function formatIndexValue(n: number | null | undefined, unit?: 'point' | 'usd') {
  if (n == null || Number.isNaN(n)) return '—';
  const digits = unit === 'usd' ? 2 : 0;
  return new Intl.NumberFormat('fa-IR', {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(digits === 0 ? Math.round(n) : n);
}

function formatIndexPct(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return null;
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}٪`;
}

function IndexSparkline({ index, onOpen }: { index: MarketIndex; onOpen?: () => void }) {
  const values = index.history.map((h) => h.value).filter((v) => v > 0);
  const up = (index.changePct ?? 0) >= 0;
  const stroke = up ? '#15803d' : '#b91c1c';
  const fill = up ? 'rgba(21,128,61,0.12)' : 'rgba(185,28,28,0.10)';
  const pct = formatIndexPct(index.changePct);

  let path = '';
  let area = '';
  if (values.length >= 2) {
    const w = 120;
    const h = 36;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const pts = values.map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = 2 + (1 - (v - min) / range) * (h - 4);
      return { x, y };
    });
    path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    area = `${path} L ${pts[pts.length - 1].x.toFixed(1)} ${h} L ${pts[0].x.toFixed(1)} ${h} Z`;
  }

  return (
    <button
      type="button"
      disabled={!onOpen}
      onClick={onOpen}
      className="flex shrink-0 items-center gap-3 rounded-xl border border-navy-900/10 bg-white px-3 py-2 text-start shadow-sm transition hover:border-navy-900/25 disabled:cursor-default disabled:hover:border-navy-900/10"
    >
      <div className="shrink-0">
        <div className="text-[11px] text-navy-800/55">{index.nameFa}</div>
        <div className="mt-0.5 text-base font-semibold tabular-nums leading-6 text-navy-900">
          {formatIndexValue(index.lastValue, index.unit)}
          {index.unit === 'usd' && index.lastValue != null && (
            <span className="ms-1 text-[11px] font-medium text-navy-800/55">دلار</span>
          )}
        </div>
        {pct && (
          <div className={clsx('text-[11px] font-medium', up ? 'text-emerald-700' : 'text-red-700')}>
            {pct}
          </div>
        )}
      </div>
      <div className="hidden w-[7.5rem] shrink-0 sm:block">
        {values.length >= 2 ? (
          <svg viewBox="0 0 120 36" className="h-9 w-full" aria-hidden>
            <path d={area} fill={fill} />
            <path d={path} fill="none" stroke={stroke} strokeWidth={1.8} strokeLinejoin="round" />
          </svg>
        ) : (
          <div className="flex h-9 items-center justify-center text-[10px] text-navy-800/35">بدون روند</div>
        )}
      </div>
    </button>
  );
}

export default function MarketPage() {
  const router = useRouter();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quotesReady, setQuotesReady] = useState(false);
  const [indices, setIndices] = useState<MarketIndex[]>([]);
  const [q, setQ] = useState('');
  const [assetType, setAssetType] = useState('');
  const [sort, setSort] = useState<SortKey | ''>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const assetTypeRef = useRef(assetType);
  assetTypeRef.current = assetType;
  const sortRef = useRef(sort);
  const sortDirRef = useRef(sortDir);
  const filtersRef = useRef(filters);
  sortRef.current = sort;
  sortDirRef.current = sortDir;
  filtersRef.current = filters;

  async function load(
    nextPage = page,
    query = q,
    type = assetType,
    sortBy = sortRef.current,
    direction = sortDirRef.current,
    columnFilters = filtersRef.current,
  ) {
    const seq = ++requestSeq.current;
    try {
      const params = new URLSearchParams();
      const text = query.trim();
      if (text) params.set('q', text);
      if (type) params.set('assetType', type);
      if (sortBy) {
        params.set('sort', sortBy);
        params.set('dir', direction);
      }
      const active = Object.fromEntries(Object.entries(columnFilters).filter(([, value]) => value.trim()));
      if (Object.keys(active).length) params.set('filters', JSON.stringify(active));
      params.set('take', String(PAGE_SIZE));
      params.set('page', String(nextPage));
      const data = await api<QuotesPage>(`/market/quotes?${params}`);
      if (seq !== requestSeq.current) return;
      setQuotes(data.items ?? []);
      setTotal(data.total ?? 0);
      setTotalPages(data.totalPages ?? 1);
      setPage(data.page ?? nextPage);
      setUpdatedAt(data.updatedAt ?? null);
    } finally {
      if (seq === requestSeq.current) setQuotesReady(true);
    }
  }

  async function loadIndices() {
    try {
      const data = await api<MarketIndex[]>('/market/indices?days=60');
      setIndices(data);
    } catch {
      setIndices([]);
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace('/');
      return;
    }
    api<{ role?: UserRole }>('/users/me')
      .then((u) => {
        const admin = u.role === 'ADMIN' || getUserRole() === 'ADMIN';
        if (u.role) setUserRole(u.role);
        setIsAdmin(admin);
      })
      .catch(() => undefined);
    loadIndices().catch(() => undefined);
  }, [router]);

  useEffect(() => {
    if (!getToken()) return;
    const timer = window.setTimeout(() => {
      void load(1, q, assetTypeRef.current).catch((e) => setMsg((e as Error).message));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, filters]);

  function onAssetType(next: string) {
    setAssetType(next);
    setPage(1);
    void load(1, q, next).catch((e) => setMsg((e as Error).message));
  }

  function toggleSort(column: SortKey) {
    const nextDir = sortRef.current === column && sortDirRef.current === 'desc' ? 'asc' : 'desc';
    sortRef.current = column;
    sortDirRef.current = nextDir;
    setSort(column);
    setSortDir(nextDir);
    setPage(1);
    void load(1, q, assetTypeRef.current, column, nextDir).catch((e) => setMsg((e as Error).message));
  }

  async function goToPage(next: number) {
    const clamped = Math.min(Math.max(next, 1), totalPages);
    setPage(clamped);
    await load(clamped);
  }

  async function ingest() {
    setLoading(true);
    setMsg('');
    try {
      const res = await api<IngestResult>('/market/ingest', { method: 'POST' });
      if (res.started || res.messageFa) {
        setMsg(res.messageFa || 'به‌روزرسانی بازار شروع شد.');
      } else {
        const src = res.source ? ` (منبع: ${res.source})` : '';
        const days =
          res.dayCount && res.dayCount > 1
            ? ` — ${res.dayCount.toLocaleString('fa-IR')} روز به‌روزرسانی شد`
            : '';
        setMsg(
          `به‌روزرسانی انجام شد: ${(res.upserted ?? 0).toLocaleString('fa-IR')} ردیف${days}${src}`,
        );
        await Promise.all([load(1), loadIndices()]);
      }
    } catch (e) {
      const raw = e instanceof Error ? e.message : 'به‌روزرسانی بازار ناموفق بود.';
      setMsg(
        /failed to fetch|networkerror|load failed/i.test(raw)
          ? 'ارتباط با سرور هنگام به‌روزرسانی قطع شد. متن خطا در بخش خطاهای مشاهده‌شدهٔ تنظیمات ادمین می‌ماند.'
          : raw,
      );
    } finally {
      setLoading(false);
    }
  }

  const updatedLabel = updatedAt ? formatShamsiDateTime(updatedAt) : null;

  return (
    <div className="space-y-6">
      {loading && (
        <WaitingOverlay
          title="در حال شروع به‌روزرسانی بازار"
          description="درخواست ثبت می‌شود و دریافت نمادها در پس‌زمینه ادامه پیدا می‌کند."
          steps={[
            'اتصال به منبع داده بازار...',
            'دریافت فهرست نمادها...',
            'ذخیره قیمت و حجم معاملات...',
            'بروزرسانی EPS و P/E...',
            'خواندن شاخص کل و هم‌وزن...',
          ]}
        />
      )}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">بازار سهام تهران</h1>
          <p className="mt-2 text-navy-800/70">قیمت، EPS و P/E بازار، به‌علاوهٔ آخرین نسبت‌های استخراج‌شده از صورت مالی</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {isAdmin && (
            <button className="btn-primary" onClick={ingest} disabled={loading}>
              {loading ? 'در حال دریافت...' : 'به‌روزرسانی از TSETMC'}
            </button>
          )}
          <p className="text-xs text-navy-800/50">
            آخرین به‌روزرسانی: {!quotesReady ? 'در حال بارگذاری...' : updatedLabel ?? 'هنوز انجام نشده'}
          </p>
        </div>
      </div>
      {indices.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {indices.map((index) => (
            <IndexSparkline
              key={index.key}
              index={index}
              onOpen={index.id ? () => router.push(`/market/${index.id}`) : undefined}
            />
          ))}
        </div>
      )}

      {msg && <p className="text-sm text-navy-800/80">{msg}</p>}

      <TehranMarketChat />

      <div className="card flex flex-wrap gap-3">
        <input
          className="input max-w-xs"
          placeholder="جستجوی نماد..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select className="input max-w-xs" value={assetType} onChange={(e) => onAssetType(e.target.value)}>
          <option value="">همه دارایی‌ها</option>
          <option value="STOCK">سهام</option>
          <option value="GOLD_ETF">طلا</option>
          <option value="OPTION">اختیار</option>
          <option value="DEPOSIT">سپرده</option>
        </select>
        {total > 0 && (
          <span className="self-center text-sm text-navy-800/55">
            {total.toLocaleString('fa-IR')} نماد
          </span>
        )}
      </div>

      <p className="text-xs leading-6 text-navy-800/55">
        نسبت‌های بنیادی از آخرین صورت مالی آنالیزشدهٔ هر سهم‌اند. اگر نسبتی استخراج نشده باشد «-» دیده می‌شود. در فیلتر
        همان ستون، «-» فقط ردیف‌های بدون آن نسبت را می‌آورد. جدول به چپ و راست اسکرول می‌شود.
      </p>
      <div className="card overflow-x-auto p-0">
        <table className="w-max min-w-full text-sm">
          <thead className="bg-navy-900 text-white">
            <tr>
              {COLUMNS.map((column) => (
                <th key={column.key} className="whitespace-nowrap px-3 py-3 text-start font-medium">
                  <button type="button" className="font-medium text-white" onClick={() => toggleSort(column.key)}>
                    {column.label}
                    {sort === column.key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
            <tr className="bg-white">
              {COLUMNS.map((column) => (
                <th key={column.key} className="px-2 py-2 text-start font-normal">
                  <input
                    className="input !w-28 !px-2 !py-1 text-xs text-navy-900 placeholder:text-navy-800/40"
                    dir="ltr"
                    aria-label={`فیلتر ${column.label}`}
                    placeholder="فیلتر"
                    value={filters[column.key]}
                    onChange={(e) => setFilters((prev) => ({ ...prev, [column.key]: e.target.value }))}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {quotes.map((row) => (
              <tr
                key={row.id}
                className="cursor-pointer border-b border-navy-900/5 odd:bg-white even:bg-navy-50/40 hover:bg-gold-400/10"
                onClick={() => router.push(`/market/${row.id}`)}
              >
                {COLUMNS.map((column) => (
                  <td
                    key={column.key}
                    className={
                      column.key === 'symbol'
                        ? 'whitespace-nowrap px-3 py-2.5 font-medium text-navy-900'
                        : 'whitespace-nowrap px-3 py-2.5'
                    }
                  >
                    {cellValue(row, column.key)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!quotesReady && (
          <p className="p-6 text-sm text-navy-800/60">در حال بارگذاری...</p>
        )}
        {quotesReady && quotes.length === 0 && (
          <p className="p-6 text-sm text-navy-800/60">
            {q.trim() || assetType || Object.values(filters).some((value) => value.trim())
              ? 'نمادی با این جستجو پیدا نشد.'
              : isAdmin
                ? 'داده‌ای نیست. دکمه به‌روزرسانی را بزنید.'
                : 'داده‌ای نیست. مدیر سیستم باید بازار را به‌روزرسانی کند.'}
          </p>
        )}
      </div>

      {total > PAGE_SIZE && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            className="btn-secondary !px-3 !py-1.5 text-xs"
            disabled={page <= 1}
            onClick={() => goToPage(page - 1)}
          >
            قبلی
          </button>
          <span className="text-sm text-navy-800/70">
            صفحه {page.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}
          </span>
          <button
            type="button"
            className="btn-secondary !px-3 !py-1.5 text-xs"
            disabled={page >= totalPages}
            onClick={() => goToPage(page + 1)}
          >
            بعدی
          </button>
        </div>
      )}
    </div>
  );
}
