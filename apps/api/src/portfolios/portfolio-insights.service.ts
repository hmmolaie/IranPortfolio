import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetType } from '@prisma/client';
import * as XLSX from 'xlsx';
import { PrismaService } from '../prisma/prisma.service';
import { CodalService } from '../market/codal.service';
import { PortfoliosService } from './portfolios.service';
import { depositInterestRial, effectiveCashRial } from './buy-price';
import { jalaliDateTimeToDate, jalaliMonthDays, jalaliOf } from '../fundamentals/codal-statements';

const DAY_MS = 86_400_000;
/** حداکثر نمادهایی که برای رویدادهای کدال خوانده می‌شود */
const MAX_CODAL_SYMBOLS = 12;
const CODAL_CONCURRENCY = 3;

type PriceBook = {
  bars: Map<string, Array<{ tradeDate: Date; price: number }>>;
  spots: Array<{ asOfDate: Date; usdIrr: number | null; goldGramRial: number | null }>;
  rates: RatePoint[];
  symbolIds: Map<string, string>;
};

type TrackItem = {
  symbol: string;
  assetType: AssetType;
  quantity: number;
  amountRial: number;
  unitPrice: number | null;
  instrumentId: string | null;
};

type TrackSnap = {
  kind: string;
  createdAt: Date;
  items: TrackItem[];
};

type RatePoint = { asOfDate: Date; interestRatePct: number };

const EVENT_FA: Record<string, string> = {
  BUY: 'خرید',
  SELL: 'فروش',
  DEPOSIT_CASH: 'واریز نقد',
  WITHDRAW_CASH: 'برداشت نقد',
  WEIGHT_EDIT: 'ویرایش',
  ACCEPT_REBALANCE: 'پذیرش بازچینش',
  REJECT_REBALANCE: 'رد بازچینش',
};

const ASSET_FA: Record<string, string> = {
  STOCK: 'سهام',
  GOLD_ETF: 'صندوق طلا',
  FUND: 'صندوق',
  DEPOSIT: 'سپرده',
  CASH: 'نقد',
  PHYSICAL_GOLD: 'طلای فیزیکی',
  PHYSICAL_USD: 'دلار فیزیکی',
  OPTION: 'اختیار معامله',
  INDEX: 'شاخص',
};

export type CodalEventKind = 'assembly' | 'capital' | 'dividend' | 'financial';

const CODAL_KIND_FA: Record<CodalEventKind, string> = {
  assembly: 'مجمع',
  capital: 'افزایش سرمایه',
  dividend: 'سود نقدی',
  financial: 'صورت مالی',
};

function codalKind(title: string): CodalEventKind | null {
  const t = title.replace(/\s+/g, ' ');
  if (/افزایش\s*سرمایه/.test(t)) return 'capital';
  if (/مجمع/.test(t)) return 'assembly';
  if (/سود\s*(نقدی|سهام)|تقسیم\s*سود|DPS/i.test(t)) return 'dividend';
  if (/صورت(‌|\s)?(های|ها)?\s*مالی|اطلاعات\s*و\s*صورت/.test(t)) return 'financial';
  return null;
}

/** همان روز، چند ماه شمسی قبل. اگر آن ماه آن روز را نداشته باشد، آخرین روز همان ماه. */
function shiftShamsiMonths(at: Date, monthsBack: number): Date {
  const j = jalaliOf(at);
  const total = j.jy * 12 + (j.jm - 1) - monthsBack;
  const jy = Math.floor(total / 12);
  const jm = (total % 12) + 1;
  const jd = Math.min(j.jd, jalaliMonthDays(jy, jm));
  return (
    jalaliDateTimeToDate(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')} 12:00:00`) ?? at
  );
}

function pct(from: number, to: number): number | null {
  if (!(from > 0) || !Number.isFinite(to)) return null;
  return Math.round(((to - from) / from) * 1000) / 10;
}

function qtyOf(item: { quantity: number }) {
  const qty = Number(item.quantity) || 0;
  return qty > 0 ? qty : 0;
}

/** کارنامهٔ سبد، خروجی Excel و رویدادهای کدال سهم‌های سبد؛ بدون مدل و فقط از دیتابیس */
@Injectable()
export class PortfolioInsightsService {
  private readonly logger = new Logger(PortfolioInsightsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolios: PortfoliosService,
    private readonly codal: CodalService,
  ) {}

  /**
   * بک‌تست سبد با سرمایهٔ یکسان: در هر تاریخ شروع، همان ترکیب فعلی با قیمت همان روز خریده می‌شود.
   * قیمت پایین‌تر یعنی تعداد بیشتر. نقد با نرخ سود بانکی همان دوره رشد می‌کند.
   */
  async trackRecord(userId: string, portfolioId: string, isAdmin = false) {
    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: portfolioId },
      include: {
        snapshots: {
          orderBy: { createdAt: 'asc' },
          include: { items: true },
        },
      },
    });
    if (!portfolio) throw new NotFoundException('سبد یافت نشد');
    if (!isAdmin && portfolio.userId !== userId) throw new ForbiddenException();

    const snaps: TrackSnap[] = portfolio.snapshots.map((snap) => ({
      kind: snap.kind,
      createdAt: snap.createdAt,
      items: snap.items.map((item) => ({
        symbol: item.symbol,
        assetType: item.assetType,
        quantity: Number(item.quantity) || 0,
        amountRial: Number(item.amountRial) || 0,
        unitPrice: item.unitPrice,
        instrumentId: item.instrumentId,
      })),
    }));
    const now = new Date();
    const formedAt = snaps[0]?.createdAt ?? portfolio.createdAt;
    const prices = await this.loadPriceBook(snaps);
    const latestSnap = snaps[snaps.length - 1];
    const depositInterest = depositInterestRial(
      snaps.map((snap) => ({ createdAt: snap.createdAt, items: snap.items })),
      now,
      prices.rates,
    );
    const mix = this.currentMix(
      latestSnap?.items ?? [],
      effectiveCashRial(portfolio.cashRial, latestSnap),
      prices,
      now,
      depositInterest,
    );
    const quarterAt = shiftShamsiMonths(formedAt, 3);
    const yearAt = shiftShamsiMonths(formedAt, 12);
    const rows = [
      this.backtestRow('formed', 'از روز تشکیل سبد', formedAt, mix, prices, now),
      this.backtestRow('quarter', 'اگر سه ماه پیش از تشکیل، همین سبد خریده شده بود', quarterAt, mix, prices, now),
      this.backtestRow('year', 'اگر یک سال پیش از تشکیل، همین سبد خریده شده بود', yearAt, mix, prices, now),
    ];
    return {
      noteFa:
        'سرمایهٔ شروع هر سه ردیف یکی است و همان ترکیب فعلی سبد است. در تاریخ شروع، قیمت پایین‌تر تعداد بیشتری می‌خرد و قیمت بالاتر تعداد کمتری. طلا و دلار با قیمت همان روز حساب شده‌اند. نقد و سپرده با نرخ سود بانکی اقتصاد ایران در همان بازه رشد می‌کند. کارمزد در این کارنامه نیست. نتیجهٔ گذشته آینده را تضمین نمی‌کند.',
      formedAt: formedAt.toISOString(),
      startValueRial: Math.round(mix.capitalRial),
      rows,
    };
  }

  /** وزن فعلی هر دارایی از ارزش امروز، به‌علاوهٔ نقد سبد. سرمایهٔ بک‌تست همین جمع است. */
  private currentMix(
    items: TrackItem[],
    cashRial: number,
    prices: PriceBook,
    now: Date,
    depositInterest: number,
  ): { capitalRial: number; slices: Array<TrackItem & { weight: number; cashLike: boolean }> } {
    const slices: Array<TrackItem & { value: number; cashLike: boolean }> = [];
    for (const item of items) {
      if (item.assetType === AssetType.INDEX || item.assetType === AssetType.CASH) continue;
      const cashLike = item.assetType === AssetType.DEPOSIT;
      const price = cashLike ? 1 : this.itemPrice(item, now, prices) ?? (item.unitPrice && item.unitPrice > 0 ? item.unitPrice : null);
      const qty = qtyOf(item);
      const principal = cashLike ? Math.max(qty, item.amountRial, 0) : 0;
      const value = cashLike
        ? principal + Math.max(0, depositInterest)
        : price != null && qty > 0
          ? qty * price
          : 0;
      if (!(value > 0)) continue;
      slices.push({ ...item, value, cashLike });
    }
    const cash = Math.max(0, Number(cashRial) || 0);
    if (cash > 0) {
      slices.push({
        symbol: 'CASH',
        assetType: AssetType.CASH,
        quantity: cash,
        unitPrice: 1,
        amountRial: cash,
        instrumentId: null,
        value: cash,
        cashLike: true,
      });
    }
    const capitalRial = slices.reduce((sum, slice) => sum + slice.value, 0);
    return {
      capitalRial,
      slices: slices.map((slice) => ({
        symbol: slice.symbol,
        assetType: slice.assetType,
        quantity: slice.quantity,
        amountRial: slice.amountRial,
        unitPrice: slice.unitPrice,
        instrumentId: slice.instrumentId,
        cashLike: slice.cashLike,
        weight: capitalRial > 0 ? slice.value / capitalRial : 0,
      })),
    };
  }

  private backtestRow(
    key: string,
    labelFa: string,
    startAt: Date,
    mix: { capitalRial: number; slices: Array<TrackItem & { weight: number; cashLike: boolean }> },
    prices: PriceBook,
    now: Date,
  ) {
    const startValue = mix.capitalRial;
    let endValue = 0;
    let incomplete = false;
    const missing: string[] = [];
    for (const slice of mix.slices) {
      const allocated = startValue * slice.weight;
      if (!(allocated > 0)) continue;
      if (slice.cashLike) {
        endValue += this.growCash(allocated, startAt, now, prices.rates);
        continue;
      }
      const buyPrice = this.itemPrice(slice, startAt, prices);
      const sellPrice = this.itemPrice(slice, now, prices);
      if (buyPrice == null || sellPrice == null || !(buyPrice > 0)) {
        incomplete = true;
        missing.push(slice.symbol === 'PHYSICAL_GOLD' ? 'طلای فیزیکی' : slice.symbol === 'PHYSICAL_USD' ? 'دلار فیزیکی' : slice.symbol);
        endValue += this.growCash(allocated, startAt, now, prices.rates);
        continue;
      }
      const qty = allocated / buyPrice;
      endValue += qty * sellPrice;
    }
    const startValueRial = Math.round(startValue);
    const endValueRial = Math.round(endValue);
    const pnlRial = endValueRial - startValueRial;
    return {
      key,
      labelFa,
      startAt: startAt.toISOString(),
      startValueRial,
      endValueRial,
      pnlRial,
      pnlPct: pct(startValue, endValue),
      incomplete,
      missingFa: missing,
    };
  }

  /** سود بانکی ساده روی نقد، با آخرین نرخ ثبت‌شده تا هر روز. اگر نرخی نباشد ۲۰ درصد. */
  private growCash(amount: number, from: Date, to: Date, rates: RatePoint[]) {
    if (!(amount > 0) || to.getTime() <= from.getTime()) return amount;
    let value = amount;
    let cursor = from.getTime();
    const end = to.getTime();
    while (cursor < end) {
      const rate = this.rateAt(rates, new Date(cursor));
      const nextChange = rates.find((row) => row.asOfDate.getTime() > cursor)?.asOfDate.getTime() ?? end;
      const until = Math.min(end, nextChange);
      const years = (until - cursor) / (365 * DAY_MS);
      value *= Math.pow(1 + rate / 100, years);
      cursor = until;
    }
    return value;
  }

  private rateAt(rates: RatePoint[], at: Date) {
    let found = 20;
    for (const row of rates) {
      if (row.asOfDate.getTime() > at.getTime()) break;
      found = row.interestRatePct;
    }
    return found;
  }

  private itemPrice(
    item: { assetType: AssetType; instrumentId: string | null; symbol: string },
    at: Date,
    prices: PriceBook,
  ): number | null {
    if (item.assetType === AssetType.PHYSICAL_GOLD) return this.spotPrice(prices.spots, at, 'goldGramRial');
    if (item.assetType === AssetType.PHYSICAL_USD) return this.spotPrice(prices.spots, at, 'usdIrr');
    if (item.assetType === AssetType.CASH || item.assetType === AssetType.DEPOSIT) return 1;
    const id = item.instrumentId ?? prices.symbolIds.get(item.symbol.trim()) ?? null;
    if (!id) return null;
    return this.barPrice(prices.bars.get(id) ?? [], at);
  }

  private barPrice(bars: Array<{ tradeDate: Date; price: number }>, at: Date) {
    let found: number | null = null;
    for (const bar of bars) {
      if (bar.tradeDate.getTime() > at.getTime()) break;
      found = bar.price;
    }
    return found;
  }

  private spotPrice(
    spots: Array<{ asOfDate: Date; usdIrr: number | null; goldGramRial: number | null }>,
    at: Date,
    field: 'usdIrr' | 'goldGramRial',
  ) {
    let found: number | null = null;
    for (const spot of spots) {
      if (spot.asOfDate.getTime() > at.getTime()) break;
      const value = spot[field];
      if (value != null && value > 0) found = value;
    }
    return found;
  }

  private async loadPriceBook(snaps: TrackSnap[]): Promise<PriceBook> {
    const symbols = [...new Set(snaps.flatMap((snap) => snap.items.map((item) => item.symbol.trim()).filter(Boolean)))];
    const knownIds = [...new Set(snaps.flatMap((snap) => snap.items.map((item) => item.instrumentId).filter((id): id is string => !!id)))];
    const instruments = symbols.length
      ? await this.prisma.instrument.findMany({
          where: { OR: [{ id: { in: knownIds } }, { symbol: { in: symbols } }] },
          select: { id: true, symbol: true },
        })
      : [];
    const symbolIds = new Map(instruments.map((row) => [row.symbol.trim(), row.id]));
    const ids = [...new Set([...knownIds, ...instruments.map((row) => row.id)])];
    const bars = ids.length
      ? await this.prisma.priceBar.findMany({
          where: { instrumentId: { in: ids } },
          orderBy: [{ instrumentId: 'asc' }, { tradeDate: 'asc' }],
          select: { instrumentId: true, tradeDate: true, lastPrice: true, closePrice: true },
        })
      : [];
    const byId = new Map<string, Array<{ tradeDate: Date; price: number }>>();
    for (const bar of bars) {
      const price = bar.lastPrice ?? bar.closePrice;
      if (price == null || !(price > 0)) continue;
      const list = byId.get(bar.instrumentId) ?? [];
      list.push({ tradeDate: bar.tradeDate, price });
      byId.set(bar.instrumentId, list);
    }
    const spots = await this.prisma.spotPriceDaily.findMany({
      orderBy: { asOfDate: 'asc' },
      select: { asOfDate: true, usdIrr: true, goldGramRial: true },
    });
    const macros = await this.prisma.macroSnapshot.findMany({
      where: { interestRatePct: { not: null } },
      orderBy: { asOfDate: 'asc' },
      select: { asOfDate: true, interestRatePct: true },
    });
    const rates = macros
      .filter((row) => row.interestRatePct != null && Number.isFinite(row.interestRatePct))
      .map((row) => ({ asOfDate: row.asOfDate, interestRatePct: row.interestRatePct as number }));
    return { bars: byId, spots, rates, symbolIds };
  }

  /** فایل Excel با سه برگه: خلاصه، اقلام نسخهٔ فعلی با سود و زیان و کارمزد، و رویدادها */
  async exportXlsx(userId: string, portfolioId: string, isAdmin = false): Promise<{ fileName: string; buffer: Buffer }> {
    const p = await this.portfolios.get(userId, portfolioId, isAdmin);
    const latest = p.snapshots[0];
    const items = (latest?.items ?? []) as Array<{
      symbol: string;
      assetType: string;
      quantity: number;
      amountRial: number;
      weightPct: number;
      avgBuyPrice?: number | null;
      lastPrice?: number | null;
      costBasisRial?: number | null;
      marketValueRial?: number | null;
      feeRial?: number | null;
      pnlRial?: number | null;
      reasonFa?: string | null;
    }>;
    const summary = [
      { عنوان: 'نام سبد', مقدار: p.name },
      { عنوان: 'سرمایه (ریال)', مقدار: p.capitalRial },
      { عنوان: 'نقد (ریال)', مقدار: p.cashRial },
      { عنوان: 'تاریخ ساخت', مقدار: p.createdAt.toISOString().slice(0, 10) },
      { عنوان: 'تاریخ خروجی', مقدار: new Date().toISOString().slice(0, 10) },
      {
        عنوان: 'جمع ارزش روز اقلام (ریال)',
        مقدار: Math.round(items.reduce((s, i) => s + (Number(i.marketValueRial ?? i.amountRial) || 0), 0)),
      },
      {
        عنوان: 'جمع سود و زیان پس از کارمزد (ریال)',
        مقدار: Math.round(items.reduce((s, i) => s + (Number(i.pnlRial) || 0), 0)),
      },
      {
        عنوان: 'جمع کارمزد (ریال)',
        مقدار: Math.round(items.reduce((s, i) => s + (Number(i.feeRial) || 0), 0)),
      },
    ];
    const itemRows = items.map((i) => ({
      نماد: i.symbol,
      نوع: ASSET_FA[i.assetType] ?? i.assetType,
      تعداد: i.quantity,
      'وزن ٪': Math.round((Number(i.weightPct) || 0) * 100) / 100,
      'میانگین خرید': i.avgBuyPrice ?? null,
      'آخرین قیمت': i.lastPrice ?? null,
      'بهای تمام‌شده': i.costBasisRial != null ? Math.round(i.costBasisRial) : Math.round(i.amountRial),
      'ارزش روز': i.marketValueRial != null ? Math.round(i.marketValueRial) : null,
      کارمزد: i.feeRial != null ? Math.round(i.feeRial) : null,
      'سود و زیان': i.pnlRial != null ? Math.round(i.pnlRial) : null,
      دلیل: i.reasonFa ?? '',
    }));
    const eventRows = (p.events ?? []).map((e) => ({
      تاریخ: e.createdAt.toISOString().replace('T', ' ').slice(0, 16),
      نوع: EVENT_FA[e.type] ?? e.type,
      توضیح: e.noteFa ?? '',
    }));

    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'خلاصه');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemRows.length ? itemRows : [{ نماد: '' }]), 'اقلام');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(eventRows.length ? eventRows : [{ تاریخ: '' }]), 'رویدادها');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    return { fileName: `sabadyar-${p.id}.xlsx`, buffer };
  }

  /**
   * مجمع، افزایش سرمایه، سود نقدی و صورت مالی سهم‌ها و صندوق‌های همین سبد از اطلاعیه‌های کدال.
   * هر نماد در هر روز فقط یک‌بار از کدال خوانده می‌شود (همان قاعدهٔ صفحهٔ سهم).
   */
  async codalEvents(userId: string, portfolioId: string, isAdmin = false) {
    const p = await this.portfolios.get(userId, portfolioId, isAdmin);
    const held = (p.snapshots[0]?.items ?? []).filter(
      (i) =>
        i.instrumentId &&
        (i.assetType === AssetType.STOCK || i.assetType === AssetType.FUND || i.assetType === AssetType.GOLD_ETF),
    );
    const ids = [...new Set(held.map((i) => i.instrumentId as string))].slice(0, MAX_CODAL_SYMBOLS);
    const events: Array<{
      symbol: string;
      instrumentId: string;
      kind: CodalEventKind;
      kindFa: string;
      titleFa: string;
      publishedAtFa: string;
      tracingNo: number;
      url: string;
    }> = [];
    const errors: string[] = [];
    for (let i = 0; i < ids.length; i += CODAL_CONCURRENCY) {
      await Promise.all(
        ids.slice(i, i + CODAL_CONCURRENCY).map(async (id) => {
          try {
            const data = await this.codal.getNotices(id);
            if (!data?.supported) return;
            if (data.errorFa && !data.items.length) errors.push(`${data.symbol}: ${data.errorFa}`);
            for (const item of data.items) {
              const kind = codalKind(item.titleFa);
              if (!kind) continue;
              events.push({
                symbol: data.symbol,
                instrumentId: id,
                kind,
                kindFa: CODAL_KIND_FA[kind],
                titleFa: item.titleFa,
                publishedAtFa: item.publishedAtFa,
                tracingNo: item.tracingNo,
                url: item.url,
              });
            }
          } catch (e) {
            this.logger.warn(`کدال سبد ${portfolioId}: ${(e as Error).message.slice(0, 200)}`);
          }
        }),
      );
    }
    events.sort((a, b) => b.tracingNo - a.tracingNo);
    return { symbols: ids.length, events: events.slice(0, 40), errors: errors.slice(0, 5) };
  }
}
