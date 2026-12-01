import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { fetchMajorHolders } from './shareholders-fetch';

const SPARK_POINTS = 16;
const POOL = 4;
const RETRY_GAP_MS = 30 * 60 * 1000;

@Injectable()
export class ShareholdersService {
  private readonly logger = new Logger(ShareholdersService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** همراه اینجست آخرین روز معاملاتی. اگر همین روز تازه خوانده شده باشد دوباره نمی‌رود. */
  async ingestDay(dEven: string, tradeDate: Date) {
    const prev = await this.prisma.shareholderIngest.findUnique({ where: { id: dEven } });
    if (prev?.ok) return;
    if (prev && Date.now() - prev.finishedAt.getTime() < RETRY_GAP_MS) return;
    const stocks = await this.prisma.instrument.findMany({
      where: { assetType: AssetType.STOCK, isActive: true, insCode: { not: null } },
      select: { id: true, insCode: true, symbol: true },
    });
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

  async list() {
    const latest = await this.latestRows();
    const byHolder = new Map<string, { id: string; nameFa: string; stockCount: number; buyerCount: number; sellerCount: number }>();
    for (const row of latest) {
      const current = byHolder.get(row.shareholderId) ?? {
        id: row.shareholderId,
        nameFa: row.nameFa,
        stockCount: 0,
        buyerCount: 0,
        sellerCount: 0,
      };
      current.stockCount += 1;
      if ((row.changeShares ?? 0) > 0) current.buyerCount += 1;
      if ((row.changeShares ?? 0) < 0) current.sellerCount += 1;
      byHolder.set(row.shareholderId, current);
    }
    const items = [...byHolder.values()].sort((a, b) => b.stockCount - a.stockCount || a.nameFa.localeCompare(b.nameFa, 'fa'));
    return { items };
  }

  async holder(id: string) {
    const holder = await this.prisma.majorShareholder.findUnique({ where: { id } });
    if (!holder) throw new NotFoundException('سهامدار یافت نشد');
    const rows = await this.prisma.shareholderHolding.findMany({
      where: { shareholderId: id },
      orderBy: { tradeDate: 'asc' },
      include: { instrument: { select: { id: true, symbol: true, nameFa: true } } },
    });
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = grouped.get(row.instrumentId) ?? [];
      list.push(row);
      grouped.set(row.instrumentId, list);
    }
    const stocks = [...grouped.values()]
      .map((list) => {
        const last = list[list.length - 1];
        return {
          instrumentId: last.instrument.id,
          symbol: last.instrument.symbol,
          nameFa: last.instrument.nameFa,
          percent: last.percent,
          shares: last.shares,
          changeShares: last.changeShares,
          tradeDate: last.tradeDate.toISOString(),
          spark: list.slice(-SPARK_POINTS).map((row) => row.percent),
        };
      })
      .sort((a, b) => b.percent - a.percent);
    return { id: holder.id, nameFa: holder.nameFa, stocks };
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

  /** آخرین گزارش هر زوج سهامدار و سهم */
  private latestRows() {
    return this.prisma.$queryRaw<
      Array<{ shareholderId: string; nameFa: string; instrumentId: string; percent: number; changeShares: number | null }>
    >`
      SELECT s.id AS "shareholderId", s."nameFa" AS "nameFa", h."instrumentId" AS "instrumentId",
             h.percent AS percent, h."changeShares" AS "changeShares"
      FROM (
        SELECT DISTINCT ON ("shareholderId", "instrumentId")
               "shareholderId", "instrumentId", percent, "changeShares"
        FROM "ShareholderHolding"
        ORDER BY "shareholderId", "instrumentId", "tradeDate" DESC
      ) h
      INNER JOIN "MajorShareholder" s ON s.id = h."shareholderId"
    `;
  }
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
