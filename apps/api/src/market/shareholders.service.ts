import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { fetchMajorHolders } from './shareholders-fetch';
import { boardSuffixBase, canonicalSymbol } from './symbol-canon';
import { addIsoDays } from './market-compare';

const SPARK_POINTS = 16;
const HOLDER_RANGES = ['week', 'month', 'year'] as const;
type HolderRange = (typeof HOLDER_RANGES)[number];
const HOLDER_RANGE_DAYS: Record<HolderRange, number> = {
  week: 7,
  month: 30,
  year: 365,
};

function isHolderRange(value: string | undefined): value is HolderRange {
  return HOLDER_RANGES.includes(value as HolderRange);
}

const POOL = 4;
const RETRY_GAP_MS = 30 * 60 * 1000;

@Injectable()
export class ShareholdersService {
  private readonly logger = new Logger(ShareholdersService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** همراه اینجست آخرین روز معاملاتی. اگر همین روز تازه خوانده شده باشد دوباره نمی‌رود. */
  async ingestDay(dEven: string, tradeDate: Date) {
    const collapsed = await this.prisma.majorShareholder.findUnique({ where: { externalId: '0' } });
    if (collapsed) await this.prisma.majorShareholder.delete({ where: { id: collapsed.id } });
    const prev = await this.prisma.shareholderIngest.findUnique({ where: { id: dEven } });
    if (!collapsed && prev?.ok) return;
    if (!collapsed && prev && Date.now() - prev.finishedAt.getTime() < RETRY_GAP_MS) return;
    const stocks = await this.listedInstruments(
      await this.prisma.instrument.findMany({
        where: { assetType: AssetType.STOCK, isActive: true, insCode: { not: null } },
        select: { id: true, insCode: true, symbol: true, assetType: true, isActive: true },
      }),
    );
    let saved = 0;
    let failed = 0;
    await mapPool(stocks, POOL, async (stock) => {
      if (!stock.insCode) return;
      try {
        const holders = await fetchMajorHolders(stock.insCode, tradeDate);
        saved += await this.saveHolders(stock.id, holders);
      } catch (e) {
        failed += 1;
        this.logger.warn(`سهامداران ${stock.symbol}: ${(e as Error).message.slice(0, 160)}`);
      }
    });
    const ok = saved > 0;
    await this.prisma.shareholderIngest.upsert({
      where: { id: dEven },
      create: { id: dEven, ok, saved, failed, message: ok ? '' : 'هیچ سهامدار عمده‌ای ذخیره نشد', finishedAt: new Date() },
      update: { ok, saved, failed, message: ok ? '' : 'هیچ سهامدار عمده‌ای ذخیره نشد', finishedAt: new Date() },
    });
    this.logger.log(`سهامداران عمده ${dEven}: ${saved} ردیف، ${failed} نماد ناموفق`);
  }

  async forInstrument(instrumentId: string) {
    const rows = await this.prisma.shareholderHolding.findMany({
      where: { instrumentId },
      orderBy: { tradeDate: 'asc' },
      include: { shareholder: { select: { id: true, nameFa: true } } },
    });
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = grouped.get(row.shareholderId) ?? [];
      list.push(row);
      grouped.set(row.shareholderId, list);
    }
    const items = [...grouped.values()]
      .map((list) => {
        const last = list[list.length - 1];
        return {
          id: last.shareholder.id,
          nameFa: last.shareholder.nameFa,
          percent: last.percent,
          shares: last.shares,
          changeShares: last.changeShares,
          tradeDate: last.tradeDate.toISOString(),
          spark: list.slice(-SPARK_POINTS).map((row) => row.percent),
        };
      })
      .sort((a, b) => b.percent - a.percent);
    return { items };
  }

  async list(rangeRaw?: string) {
    const range: HolderRange = isHolderRange(rangeRaw) ? rangeRaw : 'month';
    const latest = await this.listedInstruments(await this.latestRows());
    const history = await this.listedInstruments(await this.holdingHistory());
    const prices = await this.latestPrices([
      ...new Set([...latest, ...history].map((row) => row.instrumentId)),
    ]);
    const window = this.sparkWindow(history, range);
    const sparks = this.holderSparks(history, prices, window.dates);
    const byHolder = new Map<string, { id: string; nameFa: string; stockCount: number; totalRial: number }>();
    for (const row of latest) {
      const current = byHolder.get(row.shareholderId) ?? {
        id: row.shareholderId,
        nameFa: row.nameFa,
        stockCount: 0,
        totalRial: 0,
      };
      current.stockCount += 1;
      const price = prices.get(row.instrumentId);
      if (price != null && price > 0 && row.shares > 0) current.totalRial += row.shares * price;
      byHolder.set(row.shareholderId, current);
    }
    const ranked = [...byHolder.values()].sort(
      (a, b) => b.totalRial - a.totalRial || b.stockCount - a.stockCount || a.nameFa.localeCompare(b.nameFa, 'fa'),
    );
    const items = ranked.map((row, index) => ({
      id: row.id,
      nameFa: row.nameFa,
      rank: index + 1,
      stockCount: row.stockCount,
      hemmat: row.totalRial / 1e12,
      spark: sparks.get(row.id) ?? [],
    }));
    return { items, range, from: window.from, to: window.to };
  }

  async holder(id: string) {
    const holder = await this.prisma.majorShareholder.findUnique({ where: { id } });
    if (!holder) throw new NotFoundException('سهامدار یافت نشد');
    const rows = await this.prisma.shareholderHolding.findMany({
      where: { shareholderId: id },
      orderBy: { tradeDate: 'asc' },
      include: { instrument: { select: { id: true, symbol: true, nameFa: true, isActive: true, assetType: true } } },
    });
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = grouped.get(row.instrumentId) ?? [];
      list.push(row);
      grouped.set(row.instrumentId, list);
    }
    const latest = await this.listedInstruments(
      [...grouped.values()].map((list) => {
        const last = list[list.length - 1];
        return {
          instrumentId: last.instrument.id,
          symbol: canonicalSymbol(last.instrument.symbol.replace(/#.*$/, '')),
          nameFa: last.instrument.nameFa,
          isActive: last.instrument.isActive,
          assetType: last.instrument.assetType,
          percent: last.percent,
          shares: last.shares,
          changeShares: last.changeShares,
          tradeDate: last.tradeDate.toISOString(),
          spark: list.slice(-SPARK_POINTS).map((row) => row.percent),
        };
      }),
    );
    const weights = await this.portfolioWeights(latest);
    const stocks = latest
      .map((stock, index) => ({
        instrumentId: stock.instrumentId,
        symbol: stock.symbol,
        nameFa: stock.nameFa,
        percent: stock.percent,
        shares: stock.shares,
        changeShares: stock.changeShares,
        tradeDate: stock.tradeDate,
        spark: stock.spark,
        portfolioPct: weights[index] ?? 0,
      }))
      .sort((a, b) => b.portfolioPct - a.portfolioPct || b.percent - a.percent);
    return { id: holder.id, nameFa: holder.nameFa, stocks };
  }

  /** سهم هر نماد از ارزش روزِ همهٔ سهم‌های همین سهامدار. اگر قیمت نباشد، از تعداد سهم. */
  private async portfolioWeights(stocks: Array<{ instrumentId: string; shares: number }>) {
    const prices = await this.latestPrices(stocks.map((stock) => stock.instrumentId));
    const values = stocks.map((stock) => {
      const price = prices.get(stock.instrumentId);
      return price != null && price > 0 && stock.shares > 0 ? stock.shares * price : 0;
    });
    let total = values.reduce((sum, value) => sum + value, 0);
    const basis = total > 0 ? values : stocks.map((stock) => (stock.shares > 0 ? stock.shares : 0));
    if (total <= 0) total = basis.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return stocks.map(() => 0);
    return basis.map((value) => Math.round((value / total) * 10000) / 100);
  }

  private async latestPrices(ids: string[]) {
    const out = new Map<string, number>();
    if (!ids.length) return out;
    const rows = await this.prisma.$queryRaw<Array<{ instrumentId: string; price: number | null }>>`
      SELECT DISTINCT ON ("instrumentId") "instrumentId",
             COALESCE("lastPrice", "closePrice") AS price
      FROM "PriceBar"
      WHERE "instrumentId" IN (${Prisma.join(ids)})
      ORDER BY "instrumentId", "tradeDate" DESC
    `;
    for (const row of rows) {
      if (row.price != null && row.price > 0) out.set(row.instrumentId, row.price);
    }
    return out;
  }

  private async saveHolders(instrumentId: string, holders: Awaited<ReturnType<typeof fetchMajorHolders>>) {
    let saved = 0;
    for (const holder of holders) {
      const shareholder = await this.prisma.majorShareholder.upsert({
        where: { externalId: holder.externalId },
        create: { externalId: holder.externalId, nameFa: holder.nameFa },
        update: { nameFa: holder.nameFa },
      });
      await this.prisma.shareholderHolding.upsert({
        where: {
          shareholderId_instrumentId_tradeDate: {
            shareholderId: shareholder.id,
            instrumentId,
            tradeDate: holder.tradeDate,
          },
        },
        create: {
          shareholderId: shareholder.id,
          instrumentId,
          tradeDate: holder.tradeDate,
          shares: holder.shares,
          percent: holder.percent,
          changeShares: holder.changeShares,
        },
        update: {
          shares: holder.shares,
          percent: holder.percent,
          changeShares: holder.changeShares,
        },
      });
      saved += 1;
    }
    return saved;
  }

  private sparkWindow(
    history: Array<{ tradeDate: Date }>,
    range: HolderRange,
  ): { dates: string[]; from: string | null; to: string | null } {
    const allDates = [...new Set(history.map((row) => dayKey(row.tradeDate)))].sort();
    const to = allDates[allDates.length - 1] ?? null;
    if (!to) return { dates: [], from: null, to: null };
    const from = addIsoDays(to, -HOLDER_RANGE_DAYS[range]);
    return { dates: allDates.filter((date) => date >= from && date <= to), from, to };
  }

  /** ارزش پرتفو با قیمت روز، تا صعود یعنی خرید و نزول یعنی فروش باشد نه نوسان قیمت. */
  private holderSparks(
    history: Array<{ shareholderId: string; instrumentId: string; tradeDate: Date; shares: number }>,
    prices: Map<string, number>,
    dates: string[],
  ) {
    const totals = new Map<string, Map<string, number>>();
    for (const row of history) {
      const price = prices.get(row.instrumentId);
      if (price == null || price <= 0 || row.shares <= 0) continue;
      const byDate = totals.get(row.shareholderId) ?? new Map<string, number>();
      const key = dayKey(row.tradeDate);
      byDate.set(key, (byDate.get(key) ?? 0) + (row.shares * price) / 1e12);
      totals.set(row.shareholderId, byDate);
    }
    const sparks = new Map<string, Array<number | null>>();
    for (const [holderId, byDate] of totals) {
      let seen = false;
      sparks.set(
        holderId,
        dates.map((date) => {
          const value = byDate.get(date);
          if (value != null) {
            seen = true;
            return Math.round(value * 10000) / 10000;
          }
          return seen ? 0 : null;
        }),
      );
    }
    return sparks;
  }

  private holdingHistory() {
    return this.prisma.$queryRaw<
      Array<{
        shareholderId: string;
        instrumentId: string;
        symbol: string;
        assetType: AssetType;
        isActive: boolean;
        tradeDate: Date;
        shares: number;
      }>
    >`
      SELECT h."shareholderId" AS "shareholderId", h."instrumentId" AS "instrumentId",
             i.symbol AS symbol, i."assetType" AS "assetType", i."isActive" AS "isActive",
             h."tradeDate" AS "tradeDate", h.shares AS shares
      FROM "ShareholderHolding" h
      INNER JOIN "Instrument" i ON i.id = h."instrumentId"
      ORDER BY h."tradeDate" ASC
    `;
  }

  /** آخرین گزارش هر زوج سهامدار و سهم */
  private latestRows() {
    return this.prisma.$queryRaw<
      Array<{
        shareholderId: string;
        nameFa: string;
        instrumentId: string;
        symbol: string;
        assetType: AssetType;
        isActive: boolean;
        percent: number;
        shares: number;
        changeShares: number | null;
      }>
    >`
      SELECT s.id AS "shareholderId", s."nameFa" AS "nameFa", h."instrumentId" AS "instrumentId",
             i.symbol AS symbol, i."assetType" AS "assetType", i."isActive" AS "isActive",
             h.percent AS percent, h.shares AS shares, h."changeShares" AS "changeShares"
      FROM (
        SELECT DISTINCT ON ("shareholderId", "instrumentId")
               "shareholderId", "instrumentId", percent, shares, "changeShares"
        FROM "ShareholderHolding"
        ORDER BY "shareholderId", "instrumentId", "tradeDate" DESC
      ) h
      INNER JOIN "MajorShareholder" s ON s.id = h."shareholderId"
      INNER JOIN "Instrument" i ON i.id = h."instrumentId"
    `;
  }

  /** تابلو ۲ و ۳ و نماد کنارگذاشته‌شده در فهرست سهامدار نمی‌آید. */
  private async listedInstruments<T extends { symbol: string; assetType: AssetType; isActive: boolean }>(rows: T[]) {
    const active = await this.prisma.instrument.findMany({
      where: { isActive: true, assetType: { notIn: [AssetType.INDEX, AssetType.OPTION] } },
      select: { symbol: true, assetType: true },
    });
    const bases = new Set(
      active.filter((row) => !row.symbol.includes('#')).map((row) => `${row.assetType}|${canonicalSymbol(row.symbol)}`),
    );
    return rows.filter((row) => {
      if (!row.isActive || row.symbol.includes('#')) return false;
      const base = boardSuffixBase(row.symbol);
      return !base || !bases.has(`${row.assetType}|${base}`);
    });
  }
}

function dayKey(value: Date | string) {
  return new Date(value).toISOString().slice(0, 10);
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  if (!items.length) return;
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const current = index;
      index += 1;
      await fn(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}
