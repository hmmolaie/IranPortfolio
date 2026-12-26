'use client';

import { useId, useMemo, useState } from 'react';
import { formatNum } from '@/lib/api';

export type CalculatorInitial = {
  symbol?: string | null;
  underlying?: string | null;
  side?: 'CALL' | 'PUT' | null;
  strike?: number | string | null;
  premium?: number | string | null;
  spot?: number | string | null;
  size?: number | string | null;
};

const str = (v: number | string | null | undefined, fallback = '') =>
  v == null || v === '' ? fallback : String(v);

type Side = 'CALL' | 'PUT';
type Strategy = 'long' | 'protective_put' | 'covered_call';

const STRATEGY_FA: Record<Strategy, { label: string; help: string; side: Side | null }> = {
  long: {
    label: 'خرید اختیار',
    help: 'فقط خرید همین اختیار. بیشترین زیان همان قیمت پرداختی اختیار است.',
    side: null,
  },
  protective_put: {
    label: 'پوشش با اختیار فروش',
    help: 'سهم را دارید و اختیار فروش می‌خرید تا افت زیر قیمت اعمال جبران شود.',
    side: 'PUT',
  },
  covered_call: {
    label: 'فروش اختیار خرید روی سهم موجود',
    help: 'سهم را دارید و اختیار خرید می‌فروشید؛ قیمت اختیار را می‌گیرید ولی سود بالای قیمت اعمال را از دست می‌دهید.',
    side: 'CALL',
  },
};

function parseNum(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(
    raw
      .trim()
      .replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch)))
      .replace(/[,،٬\s]/g, ''),
  );
  return Number.isFinite(n) ? n : null;
}

/** سود و زیان هر واحد در سررسید برای قیمت پایهٔ S */
function payoff(strategy: Strategy, side: Side, S: number, K: number, P: number, spot: number) {
  const callValue = Math.max(0, S - K);
  const putValue = Math.max(0, K - S);
  if (strategy === 'long') return (side === 'CALL' ? callValue : putValue) - P;
  if (strategy === 'protective_put') return S - spot + putValue - P;
  return S - spot - callValue + P; // covered call
}

function faPrice(n: number) {
  return Math.round(n).toLocaleString('fa-IR');
}

/** جمله‌ای که مرز سود و زیان را برای همان استراتژی بگوید */
function zoneFa(strategy: Strategy, side: Side, breakeven: number, strike: number, floorPnl: number | null) {
  const be = faPrice(breakeven);
  const k = faPrice(strike);
  if (strategy === 'long' && side === 'CALL') {
    return `اگر قیمت پایه در سررسید کمتر از ${be} باشد این اختیار در زیان است. از ${be} به بالا سود شروع می‌شود و با بالاتر رفتن قیمت پایه بیشتر می‌شود.`;
  }
  if (strategy === 'long' && side === 'PUT') {
    if (breakeven <= 0) return 'با این قیمت‌ها حتی اگر پایه به صفر برسد این اختیار فروش به سود نمی‌رسد.';
    return `اگر قیمت پایه در سررسید بیشتر از ${be} باشد این اختیار در زیان است. از ${be} به پایین سود شروع می‌شود و با پایین‌تر رفتن قیمت پایه بیشتر می‌شود.`;
  }
  if (strategy === 'protective_put') {
    if (floorPnl != null && floorPnl >= 0) {
      return `حتی اگر قیمت پایه تا سررسید افت کند، این پوشش زیان نمی‌دهد. نقطهٔ سربه‌سر حدود ${be} است.`;
    }
    return `اگر قیمت پایه در سررسید کمتر از ${be} باشد این موقعیت در زیان است. از ${be} به بالا سود شروع می‌شود. افت پایه زیر ${k} با اختیار فروش محدود می‌شود.`;
  }
  return `اگر قیمت پایه در سررسید کمتر از ${be} باشد این موقعیت در زیان است. از ${be} تا قیمت اعمال ${k} سود دارید و بالاتر از ${k} سود دیگر زیاد نمی‌شود.`;
}

/** ارزش اختیار در سررسید اگر قیمت پایه همان قیمت فعلی بماند؛ سقف قیمت خرید برای اینکه در سود بماند */
function expiryValue(side: Side, spot: number, strike: number) {
  return side === 'CALL' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
}

function staySpotFa(side: Side, spot: number, strike: number, premium: number | null) {
  const value = expiryValue(side, spot, strike);
  const s = faPrice(spot);
  if (!(value > 0)) {
    return `اگر قیمت پایه در سررسید همین ${s} بماند، این اختیار بی‌ارزش سررسید می‌شود. خرید با هر قیمت مثبت در زیان است.`;
  }
  const cap = faPrice(value);
  const paid =
    premium == null
      ? ''
      : premium < value
        ? ` قیمت فعلی اختیار ${faPrice(premium)} است و در این حالت سود دارد.`
        : premium > value
          ? ` قیمت فعلی اختیار ${faPrice(premium)} است و در این حالت زیان دارد.`
          : ` قیمت فعلی اختیار ${faPrice(premium)} است و در این حالت سربه‌سر است.`;
  return `اگر قیمت پایه در سررسید همین ${s} بماند، خرید این اختیار تا کمتر از ${cap} ریال در سود است. خرید ${cap} ریال سربه‌سر است و خرید گران‌تر زیان می‌دهد.${paid}`;
}

function Field({
  label,
  value,
  onChange,
  readOnly,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  readOnly?: boolean;
}) {
  return (
    <label className="block text-sm">
      <span className="label">{label}</span>
      <input
        className={`input ${readOnly ? 'bg-navy-50 text-navy-800/80' : ''}`}
        dir="ltr"
        inputMode="decimal"
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/**
 * ماشین‌حساب سود و زیان اختیار در سررسید. در صفحهٔ هر نماد اختیار (embedded) و صفحهٔ جدا استفاده می‌شود.
 */
export function OptionPayoffCalculator({
  initial,
  embedded,
}: {
  initial?: CalculatorInitial;
  /** داخل صفحهٔ نماد: بدون سرتیتر صفحه و پیوند بازگشت */
  embedded?: boolean;
}) {
  const initialSide: Side = initial?.side === 'PUT' ? 'PUT' : 'CALL';
  const [side, setSide] = useState<Side>(initialSide);
  const [strategy, setStrategy] = useState<Strategy>('long');
  const [strike, setStrike] = useState(str(initial?.strike));
  const [premium, setPremium] = useState(str(initial?.premium));
  const [spot, setSpot] = useState(str(initial?.spot));
  const symbol = initial?.symbol ?? null;
  const underlying = initial?.underlying ?? null;
  const chartId = useId().replace(/:/g, '');
  const strikeLocked = Boolean(embedded && parseNum(str(initial?.strike)) != null);
  const sideLocked = Boolean(embedded && initial?.side);

  const effectiveSide: Side = STRATEGY_FA[strategy].side ?? side;
  const K = parseNum(strike);
  const P = parseNum(premium);
  const S0 = parseNum(spot);

  const calc = useMemo(() => {
    if (K == null || !(K > 0) || P == null || P < 0 || S0 == null || !(S0 > 0)) return null;
    const breakeven =
      strategy === 'long'
        ? effectiveSide === 'CALL'
          ? K + P
          : K - P
        : strategy === 'protective_put'
          ? S0 + P
          : S0 - P;
    const anchors = [S0, K, breakeven].filter((n) => n > 0);
    const lo = Math.max(0, Math.min(...anchors) * 0.7);
    const hi = Math.max(...anchors) * 1.3;
    const n = 96;
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const S = lo + ((hi - lo) * i) / n;
      return { S, pnl: payoff(strategy, effectiveSide, S, K, P, S0) };
    });
    const pnls = pts.map((p) => p.pnl);
    const minPnl = Math.min(0, ...pnls);
    const maxPnl = Math.max(0, ...pnls);
    const maxLoss =
      strategy === 'long' ? -P : strategy === 'protective_put' ? K - S0 - P : null; // covered call: تا صفر شدن سهم
    const maxProfit =
      strategy === 'covered_call' ? K - S0 + P : strategy === 'long' && effectiveSide === 'PUT' ? K - P : null;
    const atSpot = payoff(strategy, effectiveSide, S0, K, P, S0);
    const stayValue = expiryValue(effectiveSide, S0, K);
    return { pts, minPnl, maxPnl, lo, hi, breakeven, maxLoss, maxProfit, atSpot, strike: K, spot: S0, stayValue };
  }, [K, P, S0, strategy, effectiveSide]);

  const W = 680;
  const H = 320;
  const pad = { l: 62, r: 16, t: 40, b: 36 };
  const xAt = (S: number) => (calc ? pad.l + ((S - calc.lo) / (calc.hi - calc.lo)) * (W - pad.l - pad.r) : 0);
  const yAt = (v: number) => {
    if (!calc) return 0;
    const span = Math.max(1, calc.maxPnl - calc.minPnl);
    return pad.t + (1 - (v - calc.minPnl) / span) * (H - pad.t - pad.b);
  };
  const linePath = calc
    ? calc.pts.map((p, i) => `${i ? 'L' : 'M'}${xAt(p.S).toFixed(1)},${yAt(p.pnl).toFixed(1)}`).join(' ')
    : '';
  const areaPath = calc
    ? `M${xAt(calc.lo).toFixed(1)},${yAt(0).toFixed(1)} ${calc.pts
        .map((p) => `L${xAt(p.S).toFixed(1)},${yAt(p.pnl).toFixed(1)}`)
        .join(' ')} L${xAt(calc.hi).toFixed(1)},${yAt(0).toFixed(1)} Z`
    : '';

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-6'}>
      <div>
        {embedded ? (
          <h2 className="text-lg font-semibold">ماشین‌حساب سود و زیان</h2>
        ) : (
          <h1 className="text-3xl font-bold">ماشین‌حساب استراتژی اختیار</h1>
        )}
        <p className="mt-2 text-sm text-navy-800/65">
          سود و زیان یک واحد در روز سررسید برای قیمت‌های مختلف دارایی پایه{symbol ? ` · ${symbol}` : ''}
          {underlying ? ` روی ${underlying}` : ''}. کارمزد و مالیات در این محاسبه نیست و نتیجه توصیهٔ معامله نیست.
        </p>
      </div>

      <section className="card space-y-4">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="استراتژی">
          {(Object.keys(STRATEGY_FA) as Strategy[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={strategy === k}
              className={`rounded-full px-3 py-1.5 text-sm ${strategy === k ? 'bg-navy-900 text-white' : 'bg-navy-50 text-navy-800'}`}
              onClick={() => setStrategy(k)}
            >
              {STRATEGY_FA[k].label}
            </button>
          ))}
        </div>
        <p className="text-sm leading-7 text-navy-800/70">{STRATEGY_FA[strategy].help}</p>
        {strategy === 'long' && !sideLocked && (
          <div className="flex gap-2">
            {(['CALL', 'PUT'] as Side[]).map((s) => (
              <button
                key={s}
                type="button"
                className={`rounded-lg border px-3 py-1.5 text-sm ${side === s ? 'border-navy-900 bg-navy-50' : 'border-navy-900/15'}`}
                onClick={() => setSide(s)}
              >
                {s === 'CALL' ? 'اختیار خرید' : 'اختیار فروش'}
              </button>
            ))}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="قیمت اعمال" value={strike} onChange={setStrike} readOnly={strikeLocked} />
          <Field label="قیمت اختیار" value={premium} onChange={setPremium} />
          <Field label="قیمت فعلی پایه" value={spot} onChange={setSpot} />
        </div>
      </section>

      {!calc ? (
        <p className="text-sm text-navy-800/60">قیمت اعمال، قیمت اختیار و قیمت فعلی پایه را وارد کنید.</p>
      ) : (
        <section className="card space-y-4">
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <div className="text-xs text-navy-800/55">نقطهٔ سربه‌سر</div>
              <div className="mt-1 text-lg font-semibold">{formatNum(Math.round(calc.breakeven))}</div>
            </div>
            <div>
              <div className="text-xs text-navy-800/55">بیشترین زیان</div>
              <div className="mt-1 text-lg font-semibold text-red-700">
                {calc.maxLoss == null ? 'تا افت کامل سهم' : formatNum(Math.round(calc.maxLoss))}
              </div>
            </div>
            <div>
              <div className="text-xs text-navy-800/55">بیشترین سود</div>
              <div className="mt-1 text-lg font-semibold text-emerald-700">
                {calc.maxProfit == null ? 'نامحدود' : formatNum(Math.round(calc.maxProfit))}
              </div>
            </div>
          </div>
          <p className="rounded-xl bg-navy-50 px-4 py-3 text-sm leading-7 text-navy-900">
            {staySpotFa(effectiveSide, calc.spot, calc.strike, P)}
          </p>
          <p className="text-sm leading-7 text-navy-900">
            {zoneFa(strategy, effectiveSide, calc.breakeven, calc.strike, strategy === 'protective_put' ? calc.maxLoss : null)}
          </p>
          <p className="text-sm text-navy-800/75">
            اگر سررسید امروز بود و قیمت پایه همین {faPrice(calc.spot)} می‌ماند، نتیجه برای یک واحد{' '}
            <span className={calc.atSpot > 0 ? 'font-semibold text-emerald-700' : calc.atSpot < 0 ? 'font-semibold text-red-700' : 'font-semibold'}>
              {calc.atSpot > 0 ? 'سود' : calc.atSpot < 0 ? 'زیان' : 'سربه‌سر'}
            </span>
            {calc.atSpot !== 0 ? ` ${formatNum(Math.round(Math.abs(calc.atSpot)))} ریال` : ''} است.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-navy-800/70">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-200" /> ناحیهٔ سود
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-200" /> ناحیهٔ زیان
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-0.5 bg-navy-900" /> سربه‌سر
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-0.5 border-s border-dashed border-navy-800/70" /> قیمت اعمال
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-0.5 bg-gold-500" /> قیمت فعلی پایه
            </span>
          </div>
          <div className="overflow-x-auto" dir="ltr">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[22rem]" role="img" aria-label="نمودار سود و زیان اختیار در سررسید">
              <defs>
                <clipPath id={`${chartId}-profit`}>
                  <rect x={pad.l} y={pad.t} width={W - pad.l - pad.r} height={Math.max(0, yAt(0) - pad.t)} />
                </clipPath>
                <clipPath id={`${chartId}-loss`}>
                  <rect x={pad.l} y={yAt(0)} width={W - pad.l - pad.r} height={Math.max(0, H - pad.b - yAt(0))} />
                </clipPath>
              </defs>
              <rect
                x={pad.l}
                y={pad.t}
                width={W - pad.l - pad.r}
                height={Math.max(0, yAt(0) - pad.t)}
                fill="rgba(16,185,129,0.08)"
              />
              <rect
                x={pad.l}
                y={yAt(0)}
                width={W - pad.l - pad.r}
                height={Math.max(0, H - pad.b - yAt(0))}
                fill="rgba(220,38,38,0.08)"
              />
              <path d={areaPath} fill="rgba(16,185,129,0.28)" clipPath={`url(#${chartId}-profit)`} />
              <path d={areaPath} fill="rgba(220,38,38,0.28)" clipPath={`url(#${chartId}-loss)`} />
              <line x1={pad.l} x2={W - pad.r} y1={yAt(0)} y2={yAt(0)} stroke="rgba(11,31,58,0.45)" strokeWidth={1.25} />
              <text x={W - pad.r} y={yAt(0) - 6} textAnchor="end" fontSize={10} className="fill-navy-800/70">
                صفر
              </text>
              {calc.strike >= calc.lo && calc.strike <= calc.hi && (
                <>
                  <line
                    x1={xAt(calc.strike)}
                    x2={xAt(calc.strike)}
                    y1={pad.t}
                    y2={H - pad.b}
                    stroke="rgba(11,31,58,0.45)"
                    strokeDasharray="3 3"
                  />
                  <text x={xAt(calc.strike)} y={14} textAnchor="middle" fontSize={10} className="fill-navy-800/75">
                    اعمال {faPrice(calc.strike)}
                  </text>
                </>
              )}
              {calc.breakeven > 0 && calc.breakeven >= calc.lo && calc.breakeven <= calc.hi && (
                <>
                  <line x1={xAt(calc.breakeven)} x2={xAt(calc.breakeven)} y1={pad.t} y2={H - pad.b} stroke="#0b1f3a" strokeWidth={1.5} />
                  <circle cx={xAt(calc.breakeven)} cy={yAt(0)} r={4} fill="#0b1f3a" />
                  <text
                    x={xAt(calc.breakeven)}
                    y={H - pad.b - 8}
                    textAnchor="middle"
                    fontSize={10}
                    className="fill-navy-900"
                  >
                    سربه‌سر {faPrice(calc.breakeven)}
                  </text>
                </>
              )}
              <line x1={xAt(calc.spot)} x2={xAt(calc.spot)} y1={pad.t} y2={H - pad.b} stroke="rgba(168,137,62,0.9)" strokeWidth={1.5} />
              <text x={xAt(calc.spot)} y={28} textAnchor="middle" fontSize={10} fill="#8a6230">
                فعلی {faPrice(calc.spot)}
              </text>
              <text
                x={Math.min(W - pad.r - 4, Math.max(pad.l + 4, xAt(calc.spot)))}
                y={Math.max(pad.t + 14, yAt(calc.atSpot) - 8)}
                textAnchor="middle"
                fontSize={10}
                className="fill-navy-900"
              >
                {calc.stayValue > 0 ? `سقف خرید ${faPrice(calc.stayValue)}` : 'خرید در این قیمت زیان است'}
              </text>
              <path d={linePath} fill="none" stroke="#065f46" strokeWidth={2.25} clipPath={`url(#${chartId}-profit)`} />
              <path d={linePath} fill="none" stroke="#b91c1c" strokeWidth={2.25} clipPath={`url(#${chartId}-loss)`} />
              <text x={pad.l} y={H - 8} textAnchor="start" fontSize={10} className="fill-navy-800/60">
                {faPrice(calc.lo)}
              </text>
              <text x={(pad.l + W - pad.r) / 2} y={H - 8} textAnchor="middle" fontSize={10} className="fill-navy-800/60">
                قیمت پایه در سررسید
              </text>
              <text x={W - pad.r} y={H - 8} textAnchor="end" fontSize={10} className="fill-navy-800/60">
                {faPrice(calc.hi)}
              </text>
              {[calc.minPnl, 0, calc.maxPnl].map((v) => (
                <text key={v} x={pad.l - 6} y={yAt(v) + 3} textAnchor="end" fontSize={10} className="fill-navy-800/60">
                  {Math.round(v).toLocaleString('fa-IR')}
                </text>
              ))}
            </svg>
          </div>
          <p className="text-xs leading-6 text-navy-800/55">
            محور افقی قیمت دارایی پایه در روز سررسید است؛ سمت چپ قیمت پایین‌تر و سمت راست قیمت بالاتر. محور عمودی سود یا
            زیان یک واحد به ریال است. بالای خط صفر سود و پایین آن زیان است. خط پررنگ سربه‌سر، خط چین قیمت اعمال، و خط
            طلایی قیمت فعلی پایه است. روی خط طلایی نوشته شده اگر پایه در سررسید همین‌جا بماند، خرید اختیار تا چه قیمتی در
            سود است.
          </p>
        </section>
      )}
    </div>
  );
}
