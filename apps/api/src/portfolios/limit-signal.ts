export const DEFAULT_LIMIT_PCT = 20;

export function limitApplies(assetType?: string | null, symbol?: string | null): boolean {
  return assetType === 'STOCK' && symbol !== 'CASH';
}

export function clampLimitPct(value: unknown, fallback = DEFAULT_LIMIT_PCT): number {
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0.1 && n <= 90) return n;
  return fallback;
}

export function effectiveLimitPct(stored: number | null | undefined, profile: number | null | undefined): number {
  if (stored != null && Number.isFinite(stored) && stored >= 0.1 && stored <= 90) return stored;
  return clampLimitPct(profile);
}

/** take: قیمت به حد سود رسیده؛ stop: قیمت به حد ضرر رسیده. هر دو سیگنال فروش‌اند. */
export function limitSignal(
  avgBuyPrice: number | null | undefined,
  lastPrice: number | null | undefined,
  stopLossPct: number,
  takeProfitPct: number,
): 'take' | 'stop' | null {
  const avg = Number(avgBuyPrice);
  const last = Number(lastPrice);
  if (!(avg > 0) || !(last > 0)) return null;
  if (last >= avg * (1 + takeProfitPct / 100)) return 'take';
  if (last <= avg * (1 - stopLossPct / 100)) return 'stop';
  return null;
}
