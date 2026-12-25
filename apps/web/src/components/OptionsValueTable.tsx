'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatNum } from '@/lib/api';

export type OptionsTableRow = {
  id: string;
  symbol: string;
  nameFa: string;
  side: 'CALL' | 'PUT';
  sideFa: string;
  underlyingSymbol: string;
  underlyingPrice: number | null;
  strike: number;
  premium: number | null;
  daysLeft: number | null;
  contractSize: number | null;
  profitPerUnit: number | null;
  profitRial: number | null;
  profitPct: number | null;
  realProfitRial: number | null;
  realProfitPct: number | null;
  tradeVolume?: number | null;
  buyQueueVolume?: number | null;
  sellQueueVolume?: number | null;
  bsPrice?: number | null;
  bsGap?: number | null;
  delta?: number | null;
  gamma?: number | null;
  theta?: number | null;
  vega?: number | null;
  rho?: number | null;
  reasonFa: string;
};

type SortKey =
  | 'symbol'
  | 'side'
  | 'underlying'
  | 'underlyingPrice'
  | 'strike'
  | 'premium'
  | 'totalCost'
  | 'costGap'
  | 'costGapPct'
  | 'buyQueue'
  | 'sellQueue'
  | 'daysLeft'
  | 'delta'
  | 'gamma'
  | 'rho'
  | 'theta'
  | 'vega'
  | 'bsPrice'
  | 'bsGap'
  | 'profit'
  | 'realProfit';

const COLUMNS: Array<{ key: SortKey; label: string; help?: string; fixed?: boolean }> = [
  { key: 'symbol', label: 'نماد', fixed: true },
  { key: 'side', label: 'نوع' },
  { key: 'underlying', label: 'دارایی پایه' },
  { key: 'underlyingPrice', label: 'قیمت پایه', help: 'آخرین قیمت ذخیره‌شدهٔ دارایی پایه' },
  { key: 'strike', label: 'اعمال', help: 'قیمت اعمال قرارداد' },
  { key: 'premium', label: 'قیمت اختیار', help: 'آخرین قیمت معاملهٔ خود اختیار (پرمیوم)' },
  {
    key: 'totalCost',
    label: 'مبلغ تمام شده',
    help: 'اختیار خرید: اعمال + قیمت اختیار. اختیار فروش: قیمت پایه + قیمت اختیار.',
  },
  {
    key: 'costGap',
    label: 'مبلغ تفاوت با دارایی پایه',
    help: 'اختیار خرید: قیمت پایه − مبلغ تمام شده. اختیار فروش: اعمال − مبلغ تمام شده. مثبت (سبز) یعنی همین حالا در سود و منفی (قرمز) یعنی زیان.',
  },
  {
    key: 'costGapPct',
    label: 'درصد تفاوت با دارایی پایه',
    help: 'اختیار خرید: مبلغ تفاوت ÷ قیمت پایه × ۱۰۰. اختیار فروش: مبلغ تفاوت ÷ اعمال × ۱۰۰.',
  },
  { key: 'buyQueue', label: 'حجم صف خرید' },
  { key: 'sellQueue', label: 'حجم صف فروش' },
  { key: 'daysLeft', label: 'روز مانده', help: 'روز تقویمی تا سررسید' },
  { key: 'delta', label: 'دلتا', help: 'تغییر قیمت اختیار به ازای یک واحد تغییر قیمت سهم' },
  { key: 'gamma', label: 'گاما', help: 'تغییر دلتا به ازای یک واحد تغییر قیمت سهم' },
  { key: 'rho', label: 'رو', help: 'تغییر قیمت اختیار به ازای یک درصد تغییر نرخ بهره' },
  { key: 'theta', label: 'تتا', help: 'تغییر قیمت اختیار در یک روز، اگر بقیهٔ ورودی‌ها ثابت بمانند' },
  { key: 'vega', label: 'وگا', help: 'تغییر قیمت اختیار به ازای یک درصد تغییر نوسان' },
  {
    key: 'bsPrice',
    label: 'بلک‌شولز',
    help: 'قیمت نظری بدون سود نقدی. نوسان از بازده روزانهٔ اخیر سهم پایه است و نرخ بهره از آخرین نرخ ذخیره‌شده؛ اگر نرخ بهره نباشد از تورم استفاده می‌شود.',
  },
  {
    key: 'bsGap',
    label: 'اختلاف از بلک‌شولز',
    help: 'قیمت بازار منهای قیمت بلک‌شولز. منفی (سبز) یعنی ارزان‌تر از مدل و مثبت (قرمز) یعنی گران‌تر از مدل.',
  },
  {
    key: 'profit',
    label: 'سود',
    help: 'سود هر واحد اگر همین حالا اعمال شود. اختیار خرید: ارزش ذاتی − قیمت اختیار، درصد نسبت به قیمت اختیار. اختیار فروش: اعمال − مبلغ تمام شده، درصد نسبت به مبلغ تمام شده.',
  },
  {
    key: 'realProfit',
    label: 'سود واقعی',
    help: 'پس از کسر تورم تا سررسید. اختیار خرید: همان سود نسبت به قیمت اختیار. اختیار فروش: (اعمال − مبلغ تمام شده) نسبت به مبلغ تمام شده.',
  },
];

function parseFilterNumber(raw: string): number | null {
  let normalized = raw
    .trim()
    .replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)))
    .replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)))
    .replace(/[\s\u066C\u066B'_’]/g, (ch) => (ch === '\u066B' ? '.' : ''))
    .replace(/،/g, '')
    .replace(/٫/g, '.');
  if (!normalized) return null;
  const lastComma = normalized.lastIndexOf(',');
  const lastDot = normalized.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    normalized =
      lastComma > lastDot
        ? normalized.replace(/\./g, '').replace(',', '.')
        : normalized.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const parts = normalized.split(',');
    const thousands = parts.length > 1 && parts.slice(1).every((part) => /^\d{3}$/.test(part));
    normalized = thousands ? parts.join('') : normalized.replace(',', '.');
  } else if (lastDot >= 0) {
    const parts = normalized.split('.');
    const thousands = parts.length > 2 && parts.slice(1).every((part) => /^\d{3}$/.test(part));
    if (thousands) normalized = parts.join('');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function rowNumber(value: number | null | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

type OptionFilters = {
  q: string;
  side: '' | 'CALL' | 'PUT';
  listing: 'all' | 'traded';
  minPremium: string;
  minBuyQueue: string;
  minSellQueue: string;
  minDays: string;
  maxDays: string;
};

const INITIAL_FILTERS: OptionFilters = {
  q: '',
  side: '',
  listing: 'all',
  minPremium: '1',
  minBuyQueue: '',
  minSellQueue: '',
  minDays: '',
  maxDays: '',
};

/**
 * مبلغ تمام شده:
 * اختیار خرید = اعمال + قیمت اختیار، اختیار فروش = قیمت پایه + قیمت اختیار
 */
function totalCost(row: OptionsTableRow): number | null {
  const premium = rowNumber(row.premium);
  if (premium == null || !(premium > 0)) return null;
  if (row.side === 'PUT') {
    const underlying = rowNumber(row.underlyingPrice);
    return underlying == null ? null : underlying + premium;
  }
  const strike = rowNumber(row.strike);
  return strike == null ? null : strike + premium;
}

/** مبنای مقایسه: اختیار خرید قیمت پایه، اختیار فروش اعمال */
function gapReference(row: OptionsTableRow): number | null {
  return row.side === 'PUT' ? rowNumber(row.strike) : rowNumber(row.underlyingPrice);
}

/** رنگ مبلغ و درصد تفاوت برای هر دو نوع: مثبت یعنی در سود (سبز)، منفی زیان (قرمز) */
function gapClass(gap: number): string | undefined {
  if (gap === 0) return undefined;
  return gap > 0 ? 'text-emerald-700' : 'text-red-700';
}

/**
 * مبلغ تفاوت با دارایی پایه؛ مثبت یعنی همین حالا در سود.
 * اختیار خرید = قیمت پایه − مبلغ تمام شده، اختیار فروش = اعمال − مبلغ تمام شده
 */
function costGap(row: OptionsTableRow): number | null {
  const total = totalCost(row);
  const reference = gapReference(row);
  if (total == null || reference == null) return null;
  return reference - total;
}

/** درصد تفاوت با دارایی پایه: مبلغ تفاوت ÷ (اختیار خرید: قیمت پایه، اختیار فروش: اعمال) × ۱۰۰ */
function costGapPct(row: OptionsTableRow): number | null {
  const gap = costGap(row);
  const reference = gapReference(row);
  if (gap == null || reference == null || !(reference > 0)) return null;
  return (gap / reference) * 100;
}

function formatGreek(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 1 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return value.toLocaleString('fa-IR', { maximumFractionDigits: digits });
}

function formatQueue(value: number | null | undefined): string {
  if (value == null) return '—';
  return formatNum(value);
}

const COLUMN_STORE_KEY = 'sabadyar_option_hidden_columns';
/** صفحهٔ اختیار: پنج ردیف در دید، بقیه با اسکرول. فقط همان پنجره رسم می‌شود تا فهرست بلند کند نشود. */
const VIEW_ROWS = 5;
const ROW_PX = 64;
const SCROLL_OVERSCAN = 4;

/** محتوای هر خانهٔ جدول؛ ترتیب ستون‌ها از COLUMNS می‌آید تا پنهان کردن ستون ساده بماند */
function cellContent(row: OptionsTableRow, key: SortKey): React.ReactNode {
  switch (key) {
    case 'symbol':
      return row.symbol;
    case 'side':
      return row.sideFa;
    case 'underlying':
      return row.underlyingSymbol;
    case 'underlyingPrice':
      return row.underlyingPrice == null ? '—' : formatNum(row.underlyingPrice);
    case 'strike':
      return formatNum(row.strike);
    case 'premium':
      return row.premium == null || !(row.premium > 0) ? '—' : formatNum(row.premium);
    case 'totalCost': {
      const total = totalCost(row);
      return total == null ? '—' : formatNum(total);
    }
    case 'costGap': {
      const gap = costGap(row);
      if (gap == null) return '—';
      return (
        <span dir="ltr" className={gapClass(gap)}>
          {formatNum(gap)}
        </span>
      );
    }
    case 'costGapPct': {
      const pctGap = costGapPct(row);
      if (pctGap == null) return '—';
      return (
        <span dir="ltr" className={gapClass(pctGap)}>
          {pctGap.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪
        </span>
      );
    }
    case 'buyQueue':
      return formatQueue(row.buyQueueVolume);
    case 'sellQueue':
      return formatQueue(row.sellQueueVolume);
    case 'daysLeft':
      return row.daysLeft == null ? '—' : Math.round(row.daysLeft).toLocaleString('fa-IR');
    case 'delta':
      return formatGreek(row.delta);
    case 'gamma':
      return formatGreek(row.gamma);
    case 'rho':
      return formatGreek(row.rho);
    case 'theta':
      return formatGreek(row.theta);
    case 'vega':
      return formatGreek(row.vega);
    case 'bsPrice':
      return row.bsPrice == null ? '—' : formatNum(row.bsPrice);
    case 'bsGap': {
      if (row.bsGap == null) return '—';
      const tone = row.bsGap < 0 ? 'text-emerald-700' : row.bsGap > 0 ? 'text-red-700' : undefined;
      return (
        <span dir="ltr" className={tone}>
          {formatNum(row.bsGap)}
        </span>
      );
    }
    case 'profit':
      if (row.profitRial == null || row.profitPct == null) return <span className="text-navy-800/45">—</span>;
      return (
        <>
          <div
            className={row.profitRial >= 0 ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}
            title={`${row.profitPct.toLocaleString('fa-IR')}٪ نسبت به ${row.side === 'PUT' ? 'مبلغ تمام شده' : 'قیمت اختیار'}${
              row.contractSize != null ? ` · اندازهٔ قرارداد ${formatNum(row.contractSize)}` : ''
            }`}
          >
            {Math.round(row.profitRial).toLocaleString('fa-IR')}
          </div>
          <div className="text-[11px] leading-4 text-navy-800/55">
            {row.profitPct.toLocaleString('fa-IR', { maximumFractionDigits: 0 })}٪
          </div>
        </>
      );
    case 'realProfit':
      if (row.realProfitRial == null || row.realProfitPct == null) return <span className="text-navy-800/45">—</span>;
      return (
        <>
          <div className={row.realProfitRial >= 0 ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>
            {Math.round(row.realProfitRial).toLocaleString('fa-IR')}
          </div>
          <div className="text-xs text-navy-800/55">
            {Math.round(row.realProfitPct).toLocaleString('fa-IR')}٪ پس از تورم{' '}
            {row.daysLeft == null ? '—' : Math.round(row.daysLeft).toLocaleString('fa-IR')} روز
          </div>
        </>
      );
    default:
      return null;
  }
}

function sortValue(row: OptionsTableRow, key: SortKey): string | number | null {
  if (key === 'symbol') return row.symbol;
  if (key === 'side') return row.sideFa;
  if (key === 'underlying') return row.underlyingSymbol;
  if (key === 'underlyingPrice') return row.underlyingPrice;
  if (key === 'strike') return row.strike;
  if (key === 'premium') return row.premium;
  if (key === 'totalCost') return totalCost(row);
  if (key === 'costGap') return costGap(row);
  if (key === 'costGapPct') return costGapPct(row);
  if (key === 'buyQueue') return row.buyQueueVolume ?? null;
  if (key === 'sellQueue') return row.sellQueueVolume ?? null;
  if (key === 'daysLeft') return row.daysLeft;
  if (key === 'delta') return row.delta ?? null;
  if (key === 'gamma') return row.gamma ?? null;
  if (key === 'rho') return row.rho ?? null;
  if (key === 'theta') return row.theta ?? null;
  if (key === 'vega') return row.vega ?? null;
  if (key === 'bsPrice') return row.bsPrice ?? null;
  if (key === 'bsGap') return row.bsGap ?? null;
  if (key === 'realProfit') return row.realProfitRial;
  return row.profitRial;
}

export function OptionsValueTable({
  items,
  loading,
  compact,
}: {
  items: OptionsTableRow[] | null;
  loading?: boolean;
  /** صفحهٔ یک سهم: بدون فیلتر، اول ۵ ردیف و با «نمایش بیشتر» همهٔ فهرست */
  compact?: boolean;
}) {
  const router = useRouter();
  const pageSize = 5;
  const scrollerRef = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState<OptionFilters>(INITIAL_FILTERS);
  const [applied, setApplied] = useState<OptionFilters>(INITIAL_FILTERS);
  const [sort, setSort] = useState<SortKey>('profit');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [visible, setVisible] = useState(pageSize);
  const [scrollTop, setScrollTop] = useState(0);
  const [hidden, setHidden] = useState<Set<SortKey>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLUMN_STORE_KEY) ?? '[]') as SortKey[];
      if (Array.isArray(saved)) setHidden(new Set(saved));
    } catch {
      /* بدون حافظهٔ مرورگر همهٔ ستون‌ها دیده می‌شوند */
    }
  }, []);

  function toggleColumn(key: SortKey) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(COLUMN_STORE_KEY, JSON.stringify([...next]));
      } catch {
        /* فقط تا بارگذاری بعد می‌ماند */
      }
      return next;
    });
  }

  const columns = COLUMNS.filter((c) => !hidden.has(c.key));

  const rows = useMemo(() => {
    const text = applied.q.trim();
    const premiumFloor = parseFilterNumber(applied.minPremium);
    const buyFloor = parseFilterNumber(applied.minBuyQueue);
    const sellFloor = parseFilterNumber(applied.minSellQueue);
    const minDays = parseFilterNumber(applied.minDays);
    const maxDays = parseFilterNumber(applied.maxDays);
    const list = (items ?? []).filter((row) => {
      if (applied.side && row.side !== applied.side) return false;
      if (text && !row.symbol.includes(text) && !(row.underlyingSymbol ?? '').includes(text)) return false;
      const tradeVolume = rowNumber(row.tradeVolume);
      if (applied.listing === 'traded' && !(tradeVolume != null && tradeVolume > 0)) return false;
      const premium = rowNumber(row.premium);
      if (premiumFloor != null && !(premium != null && premium > premiumFloor)) return false;
      const buyQueue = rowNumber(row.buyQueueVolume);
      if (buyFloor != null && !(buyQueue != null && buyQueue >= buyFloor)) return false;
      const sellQueue = rowNumber(row.sellQueueVolume);
      if (sellFloor != null && !(sellQueue != null && sellQueue >= sellFloor)) return false;
      const daysLeft = rowNumber(row.daysLeft);
      const daysRounded = daysLeft == null ? null : Math.round(daysLeft);
      if (minDays != null && !(daysRounded != null && daysRounded >= minDays)) return false;
      if (maxDays != null && !(daysRounded != null && daysRounded <= maxDays)) return false;
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const left = sortValue(a, sort);
      const right = sortValue(b, sort);
      if (left == null || right == null) {
        if (left == null && right == null) return a.symbol.localeCompare(b.symbol, 'fa');
        return left == null ? 1 : -1;
      }
      const cmp =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : String(left).localeCompare(String(right), 'fa');
      if (cmp !== 0) return cmp * dir;
      return a.symbol.localeCompare(b.symbol, 'fa');
    });
    return list;
  }, [items, applied, sort, sortDir]);

  useEffect(() => {
    setVisible(pageSize);
  }, [items, applied, sort, sortDir, pageSize]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: 0 });
    setScrollTop(0);
  }, [items, applied, sort, sortDir]);

  const windowStart = compact
    ? 0
    : Math.max(0, Math.floor(scrollTop / ROW_PX) - SCROLL_OVERSCAN);
  const windowEnd = compact
    ? visible
    : Math.min(rows.length, Math.ceil(scrollTop / ROW_PX) + VIEW_ROWS + SCROLL_OVERSCAN);
  const shown = rows.slice(windowStart, windowEnd);
  const padTop = compact ? 0 : windowStart * ROW_PX;
  const padBottom = compact ? 0 : Math.max(0, rows.length - windowEnd) * ROW_PX;

  function onTableScroll(event: React.UIEvent<HTMLElement>) {
    const next = event.currentTarget.scrollTop;
    setScrollTop((prev) => (Math.floor(prev / ROW_PX) === Math.floor(next / ROW_PX) ? prev : next));
  }

  function toggleSort(column: SortKey) {
    if (sort === column) {
      setSortDir((current) => (current === 'desc' ? 'asc' : 'desc'));
      return;
    }
    setSort(column);
    setSortDir('desc');
  }

  return (
    <>
      {!compact && (
        <form
          className="card space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(draft);
          }}
        >
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
            <div className="col-span-2 md:col-span-2">
              <label className="label" htmlFor="opt-q">
                جستجوی نماد یا دارایی پایه
              </label>
              <input
                id="opt-q"
                className="input"
                placeholder="مثلاً ضملی یا فملی"
                value={draft.q}
                onChange={(e) => setDraft({ ...draft, q: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="opt-side">
                نوع اختیار
              </label>
              <select
                id="opt-side"
                className="input"
                value={draft.side}
                onChange={(e) => setDraft({ ...draft, side: e.target.value as '' | 'CALL' | 'PUT' })}
              >
                <option value="">همهٔ انواع</option>
                <option value="CALL">اختیار خرید</option>
                <option value="PUT">اختیار فروش</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="opt-listing">
                وضعیت معامله
              </label>
              <select
                id="opt-listing"
                className="input"
                value={draft.listing}
                onChange={(e) => setDraft({ ...draft, listing: e.target.value as 'all' | 'traded' })}
              >
                <option value="all">تمام نمادها</option>
                <option value="traded">فقط معامله‌شده</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="opt-premium">
                قیمت اختیار بیشتر از
              </label>
              <input
                id="opt-premium"
                className="input"
                dir="ltr"
                inputMode="decimal"
                value={draft.minPremium}
                onChange={(e) => setDraft({ ...draft, minPremium: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="opt-buy">
                حداقل حجم صف خرید
              </label>
              <input
                id="opt-buy"
                className="input"
                dir="ltr"
                inputMode="decimal"
                value={draft.minBuyQueue}
                onChange={(e) => setDraft({ ...draft, minBuyQueue: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor="opt-sell">
                حداقل حجم صف فروش
              </label>
              <input
                id="opt-sell"
                className="input"
                dir="ltr"
                inputMode="decimal"
                value={draft.minSellQueue}
                onChange={(e) => setDraft({ ...draft, minSellQueue: e.target.value })}
              />
            </div>
            <div>
              <span className="label">روز مانده تا سررسید</span>
              <div className="flex items-center gap-2">
                <input
                  className="input"
                  dir="ltr"
                  inputMode="numeric"
                  aria-label="حداقل روز مانده"
                  placeholder="از"
                  value={draft.minDays}
                  onChange={(e) => setDraft({ ...draft, minDays: e.target.value })}
                />
                <span className="text-sm text-navy-800/50">تا</span>
                <input
                  className="input"
                  dir="ltr"
                  inputMode="numeric"
                  aria-label="حداکثر روز مانده"
                  placeholder="تا"
                  value={draft.maxDays}
                  onChange={(e) => setDraft({ ...draft, maxDays: e.target.value })}
                />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-navy-900/10 pt-4">
            <span className="text-sm text-navy-800/55">
              {items ? `${rows.length.toLocaleString('fa-IR')} نماد` : ''}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setDraft(INITIAL_FILTERS);
                  setApplied(INITIAL_FILTERS);
                }}
              >
                پاک کردن فیلترها
              </button>
              <button type="submit" className="btn-primary">
                اعمال فیلتر
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="text-xs text-navy-800/70 underline" onClick={() => setPickerOpen((v) => !v)}>
          {pickerOpen ? 'بستن انتخاب ستون‌ها' : `ستون‌ها${hidden.size ? ` (${hidden.size.toLocaleString('fa-IR')} پنهان)` : ''}`}
        </button>
      </div>
      {pickerOpen && (
        <div className="card flex flex-wrap gap-2 !py-3">
          {COLUMNS.filter((c) => !c.fixed).map((c) => (
            <label key={c.key} className="flex items-center gap-1.5 rounded-full bg-navy-50 px-3 py-1 text-xs">
              <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => toggleColumn(c.key)} />
              {c.label}
            </label>
          ))}
        </div>
      )}

      <section
        ref={scrollerRef}
        className={compact ? 'card overflow-x-auto p-0' : 'card max-h-[calc(3.25rem+5*4rem)] overflow-auto p-0'}
        onScroll={compact ? undefined : onTableScroll}
      >
        <table className="w-max min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-navy-900 text-white">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={`whitespace-nowrap px-3 py-3 text-start font-medium${column.key === 'profit' ? ' w-20' : ''}`}
                  title={column.help}
                >
                  <button type="button" className="font-medium text-white" onClick={() => toggleSort(column.key)}>
                    {column.label}
                    {column.help ? <span className="ms-1 text-[10px] text-white/50">ⓘ</span> : null}
                    {sort === column.key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {padTop > 0 && (
              <tr aria-hidden style={{ height: padTop }}>
                <td colSpan={columns.length} style={{ height: padTop, padding: 0, border: 0 }} />
              </tr>
            )}
            {shown.map((row, index) => (
              <tr
                key={row.id}
                className={`cursor-pointer border-b border-navy-900/5 hover:bg-gold-400/10 ${
                  (windowStart + index) % 2 === 0 ? 'bg-white' : 'bg-navy-50/40'
                }${compact ? '' : ' h-16'}`}
                onClick={() => router.push(`/market/${row.id}`)}
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={
                      column.key === 'profit'
                        ? 'w-20 whitespace-nowrap px-2 py-2.5'
                        : column.key === 'symbol'
                          ? 'whitespace-nowrap px-3 py-2.5 font-medium'
                          : 'whitespace-nowrap px-3 py-2.5'
                    }
                  >
                    {cellContent(row, column.key)}
                  </td>
                ))}
              </tr>
            ))}
            {padBottom > 0 && (
              <tr aria-hidden style={{ height: padBottom }}>
                <td colSpan={columns.length} style={{ height: padBottom, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
        {items && items.length === 0 && (
          <p className="p-6 text-sm text-navy-800/60">
            اختیار سررسیدنشده‌ای در دادهٔ امروز نیست.
          </p>
        )}
        {items && items.length > 0 && rows.length === 0 && (
          <p className="p-6 text-sm text-navy-800/60">نمادی با این فیلتر پیدا نشد.</p>
        )}
        {compact && shown.length < rows.length && (
          <div className="flex justify-center p-4">
            <button type="button" className="btn-secondary" onClick={() => setVisible(rows.length)}>
              نمایش بیشتر ({(rows.length - shown.length).toLocaleString('fa-IR')} ردیف دیگر)
            </button>
          </div>
        )}
        {!items && loading && <p className="p-6 text-sm text-navy-800/60">در حال بارگذاری...</p>}
      </section>
    </>
  );
}
