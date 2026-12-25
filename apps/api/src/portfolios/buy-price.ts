/** میانگین خرید باید قیمت هر واحد باشد. اگر مبلغ کل ردیف به‌جای آن آمده باشد، به قیمت واحد برمی‌گردد. */
export function unitAvgBuyPrice(input: {
  avgBuyPrice?: number | null;
  unitPrice?: number | null;
  quantity?: number | null;
  amountRial?: number | null;
}): number | null {
  const qty = Number(input.quantity) || 0;
  const amount = Number(input.amountRial) || 0;
  const unit =
    input.unitPrice != null && input.unitPrice > 0
      ? input.unitPrice
      : qty > 0 && amount > 0
        ? amount / qty
        : null;
  const avg = input.avgBuyPrice != null && input.avgBuyPrice > 0 ? input.avgBuyPrice : null;
  if (avg == null) return unit;
  if (qty > 1 && amount > 0 && unit != null && unit > 0) {
    const looksLikeLineTotal = Math.abs(avg - amount) <= Math.max(1, amount * 0.005);
    const looksLikeUnit = Math.abs(avg - unit) <= Math.max(1, unit * 0.02);
    if (looksLikeLineTotal && !looksLikeUnit && avg > unit * 1.5) return avg / qty;
  }
  return avg;
}

/** نقد قابل استفاده: اگر نسخه قلم نقد دارد همان مبلغ، وگرنه برای ساخت و بازچینش مدل صفر و برای ثبت دستی نقد خود سبد. */
export function effectiveCashRial(
  cashRial: number,
  snap?: {
    kind?: string | null;
    items: Array<{ assetType?: string | null; symbol: string; amountRial: number; quantity: number }>;
  } | null,
): number {
  if (!snap) return Math.max(0, Number(cashRial) || 0);
  const cashItems = snap.items.filter((item) => item.assetType === 'CASH' || item.symbol === 'CASH');
  if (cashItems.length) {
    return cashItems.reduce((sum, item) => sum + (Number(item.amountRial) || Number(item.quantity) || 0), 0);
  }
  if (snap.kind === 'SUGGESTION' || snap.kind === 'REBALANCE' || snap.kind === 'MONTHLY_EVAL') return 0;
  return Math.max(0, Number(cashRial) || 0);
}

export type BankRatePoint = { asOfDate: Date; interestRatePct: number };

const DAY_MS = 86_400_000;

/** رشد مبلغ با آخرین نرخ سود بانکی ثبت‌شده تا هر روز. اگر نرخی نباشد ۲۰ درصد. */
export function growByBankRate(amount: number, from: Date, to: Date, rates: BankRatePoint[]): number {
  if (!(amount > 0) || to.getTime() <= from.getTime()) return amount;
  let value = amount;
  let cursor = from.getTime();
  const end = to.getTime();
  while (cursor < end) {
    const rate = rateAt(rates, new Date(cursor));
    const next = rates.find((row) => row.asOfDate.getTime() > cursor)?.asOfDate.getTime() ?? end;
    const until = Math.min(end, next);
    value *= Math.pow(1 + rate / 100, (until - cursor) / (365 * DAY_MS));
    cursor = until;
  }
  return value;
}

function rateAt(rates: BankRatePoint[], at: Date) {
  let found = 20;
  for (const row of rates) {
    if (row.asOfDate.getTime() > at.getTime()) break;
    found = row.interestRatePct;
  }
  return found;
}

/** میانگین خرید فعلی از روی تغییر تعداد در نسخه‌های سبد، به ترتیب زمان. */
export function replayAverageBuys(
  snaps: Array<{
    items: Array<{
      symbol: string;
      assetType?: string | null;
      quantity: number;
      unitPrice?: number | null;
      avgBuyPrice?: number | null;
      amountRial?: number | null;
    }>;
  }>,
): Map<string, number> {
  const state = new Map<string, { qty: number; avg: number }>();
  for (const snap of snaps) {
    const seen = new Set<string>();
    for (const item of snap.items) {
      const key = `${item.assetType ?? ''}|${item.symbol.trim()}`;
      seen.add(key);
      const qty = Number(item.quantity) || 0;
      const price =
        unitAvgBuyPrice({
          avgBuyPrice: item.unitPrice,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          amountRial: item.amountRial,
        }) ?? (item.avgBuyPrice && item.avgBuyPrice > 0 ? item.avgBuyPrice : null);
      const prev = state.get(key);
      if (!(qty > 0) || price == null) {
        state.delete(key);
        continue;
      }
      if (!prev || !(prev.qty > 0)) {
        state.set(key, { qty, avg: price });
      } else if (qty > prev.qty + 1e-9) {
        const added = qty - prev.qty;
        state.set(key, { qty, avg: (prev.qty * prev.avg + added * price) / qty });
      } else {
        state.set(key, { qty, avg: prev.avg });
      }
    }
    for (const key of [...state.keys()]) {
      if (!seen.has(key)) state.delete(key);
    }
  }
  return new Map([...state.entries()].map(([key, row]) => [key, row.avg]));
}

/** سود سپرده از روی ماندهٔ هر نسخه تا امروز. اصل سپرده جدا می‌ماند. */
export function depositInterestRial(
  snaps: Array<{
    createdAt: Date;
    items: Array<{ assetType?: string | null; symbol: string; quantity: number; amountRial: number }>;
  }>,
  now: Date,
  rates: BankRatePoint[],
): number {
  let principal = 0;
  let interest = 0;
  let cursor: Date | null = null;
  for (const snap of snaps) {
    if (cursor && (principal > 0 || interest > 0)) {
      const grown = growByBankRate(principal + interest, cursor, snap.createdAt, rates);
      interest = Math.max(0, grown - principal);
    }
    const deposit = snap.items.find((item) => item.assetType === 'DEPOSIT');
    principal = deposit ? Math.max(Number(deposit.amountRial) || 0, Number(deposit.quantity) || 0) : 0;
    cursor = snap.createdAt;
  }
  if (cursor && principal > 0) {
    const grown = growByBankRate(principal + interest, cursor, now, rates);
    interest = Math.max(0, grown - principal);
  }
  return interest;
}
