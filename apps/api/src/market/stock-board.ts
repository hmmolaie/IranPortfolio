/** خواندن عدد از پاسخ بورس؛ خالی یا نامعتبر یعنی null */
export function boardNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export type DayBoard = {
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

/** ارقام روز از ردیف ذخیره‌شدهٔ تابلو */
export function dayBoardFromRaw(raw: unknown, fallback: { last?: number | null; close?: number | null; volume?: number | null }): DayBoard {
  const row = rec(raw) ?? {};
  return {
    open: boardNum(row.priceFirst ?? row.pf ?? row.open),
    high: boardNum(row.priceMax ?? row.pMax ?? row.high),
    low: boardNum(row.priceMin ?? row.pMin ?? row.low),
    last: boardNum(row.pDrCotVal ?? row.pl) ?? fallback.last ?? null,
    close: boardNum(row.pClosing ?? row.pc) ?? fallback.close ?? null,
    yesterday: boardNum(row.priceYesterday ?? row.py ?? row.yesterday),
    volume: boardNum(row.qTotTran5J ?? row.volume) ?? fallback.volume ?? null,
    valueRial: boardNum(row.qTotCap ?? row.tval ?? row.value),
    trades: boardNum(row.zTotTran ?? row.tno ?? row.trades),
  };
}

export type InstrumentSnapFields = {
  shares: number | null;
  estimatedEps: number | null;
  epsValue: number | null;
  sectorPe: number | null;
  psr: number | null;
  sectorFa: string | null;
  minYear: number | null;
  maxYear: number | null;
  avgMonthVolume: number | null;
  priceMinAllowed: number | null;
  priceMaxAllowed: number | null;
};

export function snapFromInstrumentInfo(json: unknown): InstrumentSnapFields | null {
  const root = rec(json);
  const info = rec(root?.instrumentInfo) ?? root;
  if (!info) return null;
  const eps = rec(info.eps) ?? {};
  const sector = rec(info.sector) ?? {};
  const threshold = rec(info.staticThreshold) ?? {};
  const sectorFa = typeof sector.lSecVal === 'string' ? sector.lSecVal.trim() : '';
  return {
    shares: boardNum(info.zTitad),
    estimatedEps: boardNum(eps.estimatedEPS),
    epsValue: boardNum(eps.epsValue),
    sectorPe: boardNum(eps.sectorPE),
    psr: boardNum(eps.psr),
    sectorFa: sectorFa || null,
    minYear: boardNum(info.minYear),
    maxYear: boardNum(info.maxYear),
    avgMonthVolume: boardNum(info.qTotTran5JAvg),
    priceMinAllowed: boardNum(threshold.psGelStaMin),
    priceMaxAllowed: boardNum(threshold.psGelStaMax),
  };
}

export type ClientTypeFields = {
  insCode: string;
  buyIVolume: number | null;
  buyNVolume: number | null;
  sellIVolume: number | null;
  sellNVolume: number | null;
  buyICount: number | null;
  buyNCount: number | null;
  sellICount: number | null;
  sellNCount: number | null;
  buyIValue: number | null;
  sellIValue: number | null;
};

export function clientTypeRows(json: unknown): ClientTypeFields[] {
  const root = rec(json);
  const list = Array.isArray(root?.clientTypeAllDto)
    ? root.clientTypeAllDto
    : Array.isArray(root?.clientType)
      ? root.clientType
      : Array.isArray(json)
        ? json
        : [];
  const out: ClientTypeFields[] = [];
  for (const item of list) {
    const row = rec(item);
    if (!row) continue;
    const insCode = String(row.insCode ?? row.inscode ?? '').trim();
    if (!/^\d+$/.test(insCode)) continue;
    out.push({
      insCode,
      buyIVolume: boardNum(row.buy_I_Volume ?? row.buyIVolume),
      buyNVolume: boardNum(row.buy_N_Volume ?? row.buyNVolume),
      sellIVolume: boardNum(row.sell_I_Volume ?? row.sellIVolume),
      sellNVolume: boardNum(row.sell_N_Volume ?? row.sellNVolume),
      buyICount: boardNum(row.buy_CountI ?? row.buyICount ?? row.buy_I_Count),
      buyNCount: boardNum(row.buy_CountN ?? row.buyNCount ?? row.buy_N_Count),
      sellICount: boardNum(row.sell_CountI ?? row.sellICount ?? row.sell_I_Count),
      sellNCount: boardNum(row.sell_CountN ?? row.sellNCount ?? row.sell_N_Count),
      buyIValue: boardNum(row.buy_I_Value ?? row.buyIValue),
      sellIValue: boardNum(row.sell_I_Value ?? row.sellIValue),
    });
  }
  return out;
}

/** ورود پول حقیقی تقریبی: ارزش خرید حقیقی منهای ارزش فروش حقیقی. اگر ارزش نباشد از حجم و قیمت پایانی */
export function realMoneyFlowRial(row: {
  buyIVolume: number | null;
  sellIVolume: number | null;
  buyIValue: number | null;
  sellIValue: number | null;
}, close: number | null): number | null {
  if (row.buyIValue != null && row.sellIValue != null) return row.buyIValue - row.sellIValue;
  if (close && close > 0 && row.buyIVolume != null && row.sellIVolume != null) {
    return (row.buyIVolume - row.sellIVolume) * close;
  }
  return null;
}
