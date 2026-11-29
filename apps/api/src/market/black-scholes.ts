/** قیمت و یونانی‌های بلک‌شولز بدون سود نقدی. نرخ و نوسان به‌صورت اعشاری سالانه هستند. */

export type BsSide = 'CALL' | 'PUT';

export type BlackScholes = {
  price: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
};

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const t = 1 / (1 + p * Math.abs(x));
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp((-x * x) / 2);
  return 0.5 * (1 + sign * y);
}

function roundSig(n: number, digits = 4): number {
  if (!Number.isFinite(n)) return n;
  const abs = Math.abs(n);
  if (abs === 0) return 0;
  return Number(n.toPrecision(digits));
}

/**
 * تتا به ازای یک روز و وگا و رو به ازای یک درصد.
 * اگر ورودی برای مدل کافی نباشد null برمی‌گردد.
 */
export function blackScholes(input: {
  side: BsSide;
  spot: number | null;
  strike: number | null;
  days: number | null;
  rate: number | null;
  vol: number | null;
}): BlackScholes | null {
  const spot = input.spot ?? 0;
  const strike = input.strike ?? 0;
  const days = input.days ?? 0;
  const rate = input.rate ?? 0;
  const vol = input.vol ?? 0;
  if (!(spot > 0) || !(strike > 0) || !(days > 0) || !(vol > 0) || !Number.isFinite(rate)) return null;
  if (vol > 4 || rate <= -0.99 || rate > 3) return null;
  const t = Math.max(days, 1) / 365;
  const sqrtT = Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * t) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const df = Math.exp(-rate * t);
  const pdf = normPdf(d1);
  const call = input.side === 'CALL';
  const price = call
    ? spot * normCdf(d1) - strike * df * normCdf(d2)
    : strike * df * normCdf(-d2) - spot * normCdf(-d1);
  if (!Number.isFinite(price)) return null;
  const delta = call ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (spot * vol * sqrtT);
  const thetaAnnual = call
    ? (-spot * pdf * vol) / (2 * sqrtT) - rate * strike * df * normCdf(d2)
    : (-spot * pdf * vol) / (2 * sqrtT) + rate * strike * df * normCdf(-d2);
  const vega = spot * pdf * sqrtT;
  const rho = call ? strike * t * df * normCdf(d2) : -strike * t * df * normCdf(-d2);
  return {
    price: Math.round(price),
    delta: roundSig(delta),
    gamma: roundSig(gamma, 5),
    theta: roundSig(thetaAnnual / 365),
    vega: roundSig(vega / 100),
    rho: roundSig(rho / 100),
  };
}

/** انحراف معیار بازده لگاریتمی روزانه، سالانه با ۲۵۲ روز معاملاتی. قیمت‌ها از قدیم به جدید. */
export function annualizedVol(prices: number[]): number | null {
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i += 1) {
    const prev = prices[i - 1];
    const next = prices[i];
    if (prev > 0 && next > 0) returns.push(Math.log(next / prev));
  }
  if (returns.length < 8) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  if (!(variance > 0)) return null;
  const annual = Math.sqrt(variance) * Math.sqrt(252);
  if (!(annual > 0.02) || annual > 4) return null;
  return annual;
}
