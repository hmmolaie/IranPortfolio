import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetType } from '@prisma/client';
import * as XLSX from 'xlsx';
import { PrismaService } from '../prisma/prisma.service';
import { CodalService } from '../market/codal.service';
import { PortfoliosService } from './portfolios.service';

const DAY_MS = 86_400_000;
/** حداکثر نمادهایی که برای رویدادهای کدال خوانده می‌شود */
const MAX_CODAL_SYMBOLS = 12;
const CODAL_CONCURRENCY = 3;

type PriceBook = {
  bars: Map<string, Array<{ tradeDate: Date; price: number }>>;
  spots: Array<{ asOfDate: Date; usdIrr: number | null; goldGramRial: number | null }>;
  symbolIds: Map<string, string>;
};

type TrackItem = {
  symbol: string;
  assetType: AssetType;
  quantity: number;
  unitPrice: number | null;
  instrumentId: string | null;
};

type TrackSnap = {
  createdAt: Date;
  items: TrackItem[];
};

type Lot = { qty: number; price: number };

type BookPos = {
  symbol: string;
  assetType: AssetType;
  instrumentId: string | null;
  lots: Lot[];
};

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

function pct(from: number, to: number): number | null {
  if (!(from > 0) || !Number.isFinite(to)) return null;
  return Math.round(((to - from) / from) * 1000) / 10;
}

function posKey(item: { assetType: AssetType; symbol: string }) {
  return `${item.assetType}|${item.symbol.trim()}`;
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
   * کارنامهٔ سبد: سود و زیان از روز تشکیل، و اگر سه ماه یا یک سال پیش تشکیل شده بود.
   * خرید و فروش هر نماد با قیمت همان روز حساب می‌شود. سبد ثبت‌شدهٔ کاربر هم همین کارنامه را دارد.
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
      createdAt: snap.createdAt,
      items: snap.items.map((item) => ({
        symbol: item.symbol,
        assetType: item.assetType,
        quantity: Number(item.quantity) || 0,
        unitPrice: item.unitPrice,
        instrumentId: item.instrumentId,
      })),
    }));
    const now = new Date();
    const formedAt = snaps[0]?.createdAt ?? portfolio.createdAt;
    const priceFrom = new Date(Math.min(formedAt.getTime(), now.getTime() - 365 * DAY_MS) - 45 * DAY_MS);
    const prices = await this.loadPriceBook(snaps, priceFrom);
    const rows = [
      this.trackWindow('formed', 'از روز تشکیل سبد', formedAt, formedAt, snaps, prices, now),
      this.trackWindow(
        'quarter',
        'اگر سه ماه پیش تشکیل شده بود',
        new Date(now.getTime() - 90 * DAY_MS),
        formedAt,
        snaps,
        prices,
        now,
      ),
      this.trackWindow(
        'year',
        'اگر یک سال پیش تشکیل شده بود',
        new Date(now.getTime() - 365 * DAY_MS),
        formedAt,
        snaps,
        prices,
        now,
      ),
    ];
    return {
      noteFa:
        'هر خرید با قیمت همان روز ورود و هر فروش با قیمت همان روز خروج حساب شده است. سود و زیان، فروش‌های وسط بازه را هم دارد. ارزش مانده فقط دارایی فعلی با قیمت امروز است. اگر بازه پیش از تشکیل سبد باشد، دارایی فعلی با قیمت همان روز فرض شده است. کارمزد در این کارنامه نیست. نتیجهٔ گذشته آینده را تضمین نمی‌کند.',
      formedAt: formedAt.toISOString(),
      rows,
    };
  }

  private trackWindow(
    key: string,
    labelFa: string,
    startAt: Date,
    formedAt: Date,
    snaps: TrackSnap[],
    prices: PriceBook,
    now: Date,
  ) {
    const hypothetical = startAt.getTime() < formedAt.getTime();
    const replay = hypothetical
      ? this.holdCurrentFrom(snaps, startAt, prices, now)
      : this.replayFrom(snaps, startAt, prices, now);
    return {
      key,
      labelFa,
      startAt: startAt.toISOString(),
      startValueRial: replay.startValueRial,
      endValueRial: replay.endValueRial,
      pnlRial: replay.pnlRial,
      pnlPct: replay.pnlPct,
      incomplete: replay.incomplete,
    };
  }

  /** اگر بازه پیش از تشکیل سبد باشد، دارایی فعلی با قیمت همان روز فرضی خریده شده است. */
  private holdCurrentFrom(snaps: TrackSnap[], startAt: Date, prices: PriceBook, now: Date) {
    const current = snaps[snaps.length - 1]?.items ?? [];
    return this.settleBook(this.openBook(current, startAt, prices), prices, now);
  }

  /** از آخرین وضعیت تا روز شروع، خرید و فروش بعدی با قیمت همان روز اعمال می‌شود. */
  private replayFrom(snaps: TrackSnap[], startAt: Date, prices: PriceBook, now: Date) {
    const before = [...snaps].reverse().find((snap) => snap.createdAt.getTime() <= startAt.getTime()) ?? snaps[0];
    const book = this.openBook(before?.items ?? [], startAt, prices);
    let prev = before?.items ?? [];
    for (const snap of snaps) {
      if (snap.createdAt.getTime() <= startAt.getTime()) continue;
      this.applyDiff(book, prev, snap.items, snap.createdAt, prices);
      prev = snap.items;
    }
    return this.settleBook(book, prices, now);
  }

  private openBook(items: TrackItem[], at: Date, prices: PriceBook) {
    const book = {
      positions: new Map<string, BookPos>(),
      openValue: 0,
      buyCost: 0,
      sellProceeds: 0,
      incomplete: false,
    };
    for (const item of items) {
      if (item.assetType === AssetType.CASH || item.assetType === AssetType.INDEX) continue;
      const qty = qtyOf(item);
      if (!(qty > 0)) continue;
      const price = this.itemPrice(item, at, prices) ?? (item.unitPrice && item.unitPrice > 0 ? item.unitPrice : null);
      if (price == null) {
        book.incomplete = true;
        continue;
      }
      const key = posKey(item);
      book.positions.set(key, {
        symbol: item.symbol,
        assetType: item.assetType,
        instrumentId: item.instrumentId,
        lots: [{ qty, price }],
      });
      book.buyCost += qty * price;
    }
    book.openValue = book.buyCost;
    return book;
  }

  private applyDiff(
    book: { positions: Map<string, BookPos>; openValue: number; buyCost: number; sellProceeds: number; incomplete: boolean },
    prev: TrackItem[],
    next: TrackItem[],
    at: Date,
    prices: PriceBook,
  ) {
    const prevMap = new Map(prev.map((item) => [posKey(item), item]));
    const nextMap = new Map(next.map((item) => [posKey(item), item]));
    const keys = new Set([...prevMap.keys(), ...nextMap.keys()]);
    for (const key of keys) {
      const before = prevMap.get(key);
      const after = nextMap.get(key);
      const delta = qtyOf(after ?? { quantity: 0 }) - qtyOf(before ?? { quantity: 0 });
      if (Math.abs(delta) < 1e-9) continue;
      const item = after ?? before;
      if (!item || item.assetType === AssetType.CASH || item.assetType === AssetType.INDEX) continue;
      const price = this.itemPrice(item, at, prices) ?? (item.unitPrice && item.unitPrice > 0 ? item.unitPrice : null);
      if (price == null) {
        book.incomplete = true;
        continue;
      }
      if (delta > 0) {
        const pos = book.positions.get(key) ?? {
          symbol: item.symbol,
          assetType: item.assetType,
          instrumentId: item.instrumentId ?? before?.instrumentId ?? null,
          lots: [],
        };
        pos.lots.push({ qty: delta, price });
        if (!pos.instrumentId && item.instrumentId) pos.instrumentId = item.instrumentId;
        book.positions.set(key, pos);
        book.buyCost += delta * price;
      } else {
        book.sellProceeds += this.sellLots(book, key, -delta, price);
      }
    }
  }

  private sellLots(
    book: { positions: Map<string, BookPos>; incomplete: boolean },
    key: string,
    qty: number,
    price: number,
  ) {
    const pos = book.positions.get(key);
    if (!pos) {
      book.incomplete = true;
      return qty * price;
    }
    let left = qty;
    while (left > 1e-9 && pos.lots.length) {
      const lot = pos.lots[0];
      const take = Math.min(lot.qty, left);
      lot.qty -= take;
      left -= take;
      if (lot.qty <= 1e-9) pos.lots.shift();
    }
    if (left > 1e-6) book.incomplete = true;
    if (!pos.lots.length) book.positions.delete(key);
    return qty * price;
  }

  private settleBook(
    book: { positions: Map<string, BookPos>; openValue: number; buyCost: number; sellProceeds: number; incomplete: boolean },
    prices: PriceBook,
    now: Date,
  ) {
    let endValue = 0;
    for (const pos of book.positions.values()) {
      const qty = pos.lots.reduce((sum, lot) => sum + lot.qty, 0);
      if (!(qty > 0)) continue;
      const price = this.itemPrice(pos, now, prices);
      if (price == null) {
        book.incomplete = true;
        continue;
      }
      endValue += qty * price;
    }
    const startValue = Math.round(book.openValue);
    const endValueRial = Math.round(endValue);
    const pnlRial = Math.round(endValue + book.sellProceeds - book.buyCost);
    return {
      startValueRial: startValue,
      endValueRial,
      pnlRial,
      pnlPct: pct(book.buyCost, book.buyCost + pnlRial),
      incomplete: book.incomplete,
    };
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

  private async loadPriceBook(snaps: TrackSnap[], from: Date): Promise<PriceBook> {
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
          where: { instrumentId: { in: ids }, tradeDate: { gte: from } },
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
      where: { asOfDate: { gte: from } },
      orderBy: { asOfDate: 'asc' },
      select: { asOfDate: true, usdIrr: true, goldGramRial: true },
    });
    return { bars: byId, spots, symbolIds };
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
