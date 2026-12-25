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
