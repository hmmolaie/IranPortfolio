import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { canonicalSymbol } from './symbol-canon';
import { readCodalSource } from './codal-source';
import {
  addJalaliDays,
  downloadCodalExcel,
  fetchCodalStatementPage,
  formatJalaliDate,
  tehranTodayJalali,
} from '../fundamentals/codal-statements';
import { codalUnreachable } from './codal';
import { computeRatios, normalizeFigures } from '../fundamentals/fundamental-score';
import {
  clientTypeRows,
  dayBoardFromRaw,
  realMoneyFlowRial,
  snapFromInstrumentInfo,
} from './stock-board';
import { isMonthlyActivityTitle, monthlyPeriodFromTitle, monthlySalesFromExcel } from './monthly-sales';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const POOL = 4;
const MONTHLY_PAGES = 12;

async function mapPool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

async function fetchJson(url: string) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'application/json,text/plain,*/*',
      Referer: 'https://www.tsetmc.com/',
      Origin: 'https://www.tsetmc.com',
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  const text = await res.text();
  return JSON.parse(text.replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"'));
}

@Injectable()
export class StockBoardService {
  private readonly logger = new Logger(StockBoardService.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  /** بعد از اینجست روز معاملاتی: حقیقی و حقوقی، مشخصات نماد، و گزارش ماهانهٔ تازه */
  async ingestDay(tradeDate: Date) {
    if (this.running) return;
    this.running = true;
    try {
      await this.ingestClientTypes(tradeDate);
      await this.ingestSnaps();
      await this.ingestMonthlySales();
    } finally {
      this.running = false;
    }
  }

  private async ingestClientTypes(tradeDate: Date) {
    try {
      const json = await fetchJson('https://cdn.tsetmc.com/api/ClientType/GetClientTypeAll');
      const rows = clientTypeRows(json);
      if (!rows.length) {
        this.logger.warn('حقیقی و حقوقی: پاسخ خالی');
        return;
      }
      const instruments = await this.prisma.instrument.findMany({
        where: { insCode: { in: rows.map((r) => r.insCode) } },
        select: { id: true, insCode: true },
      });
      const idByIns = new Map(instruments.map((row) => [row.insCode ?? '', row.id]));
      let saved = 0;
      for (const row of rows) {
        const instrumentId = idByIns.get(row.insCode);
        if (!instrumentId) continue;
        const data = {
          buyIVolume: row.buyIVolume,
          buyNVolume: row.buyNVolume,
          sellIVolume: row.sellIVolume,
          sellNVolume: row.sellNVolume,
          buyICount: row.buyICount,
          buyNCount: row.buyNCount,
          sellICount: row.sellICount,
          sellNCount: row.sellNCount,
          buyIValue: row.buyIValue,
          sellIValue: row.sellIValue,
        };
        await this.prisma.clientTypeDaily.upsert({
          where: { instrumentId_tradeDate: { instrumentId, tradeDate } },
          create: { instrumentId, tradeDate, ...data },
          update: data,
        });
        saved += 1;
      }
      this.logger.log(`حقیقی و حقوقی: ${saved} نماد`);
    } catch (e) {
      this.logger.warn(`حقیقی و حقوقی: ${(e as Error).message.slice(0, 180)}`);
    }
  }

  private async ingestSnaps() {
    const stocks = await this.prisma.instrument.findMany({
      where: { assetType: AssetType.STOCK, isActive: true, insCode: { not: null } },
      select: { id: true, insCode: true, symbol: true },
    });
    let saved = 0;
    await mapPool(stocks, POOL, async (stock) => {
      if (!stock.insCode) return;
      try {
        const json = await fetchJson(`https://cdn.tsetmc.com/api/Instrument/GetInstrumentInfo/${stock.insCode}`);
        const snap = snapFromInstrumentInfo(json);
        if (!snap) return;
        await this.prisma.instrumentMarketSnap.upsert({
          where: { instrumentId: stock.id },
          create: { instrumentId: stock.id, ...snap },
          update: snap,
        });
        saved += 1;
      } catch (e) {
        this.logger.warn(`مشخصات ${stock.symbol}: ${(e as Error).message.slice(0, 120)}`);
      }
    });
    this.logger.log(`مشخصات تابلو: ${saved} نماد`);
  }

  private async ingestMonthlySales() {
    const source = await readCodalSource(this.prisma);
    const today = tehranTodayJalali();
    const from = addJalaliDays(today, -45);
    const stocks = await this.prisma.instrument.findMany({
      where: { assetType: AssetType.STOCK, isActive: true },
      select: { id: true, symbol: true },
    });
    const bySymbol = new Map(stocks.map((row) => [canonicalSymbol(row.symbol), row.id]));
    let saved = 0;
    try {
      for (let page = 1; page <= MONTHLY_PAGES; page++) {
        const result = await fetchCodalStatementPage(formatJalaliDate(from), formatJalaliDate(today), page, source, '3', true, '1');
        for (const letter of result.letters) {
          if (!isMonthlyActivityTitle(letter.titleFa) || !letter.excelUrl) continue;
          const period = monthlyPeriodFromTitle(letter.titleFa);
          const instrumentId = bySymbol.get(canonicalSymbol(letter.symbol));
          if (!period || !instrumentId) continue;
          const exists = await this.prisma.monthlySale.findUnique({
            where: { instrumentId_year_month: { instrumentId, year: period.year, month: period.month } },
            select: { tracingNo: true },
          });
          if (exists?.tracingNo === letter.tracingNo) continue;
          const buf = await downloadCodalExcel(letter.excelUrl, source);
          const sales = monthlySalesFromExcel(buf);
          await this.prisma.monthlySale.upsert({
            where: { instrumentId_year_month: { instrumentId, year: period.year, month: period.month } },
            create: {
              instrumentId,
              year: period.year,
              month: period.month,
              salesMillionRial: sales,
              tracingNo: letter.tracingNo,
              titleFa: letter.titleFa,
              publishedAt: letter.publishedAt,
            },
            update: {
              salesMillionRial: sales,
              tracingNo: letter.tracingNo,
              titleFa: letter.titleFa,
              publishedAt: letter.publishedAt,
            },
          });
          saved += 1;
        }
        if (page >= result.pageCount) break;
      }
      this.logger.log(`فروش ماهانه: ${saved} گزارش تازه`);
    } catch (e) {
      const message = (e as Error).message;
      this.logger.warn(`فروش ماهانه: ${codalUnreachable(message) ? 'کدال از این سرور در دسترس نیست' : message.slice(0, 180)}`);
    }
  }

  async forInstrument(instrumentId: string) {
    const inst = await this.prisma.instrument.findUnique({
      where: { id: instrumentId },
      select: { id: true, symbol: true, assetType: true },
    });
    if (!inst) throw new NotFoundException('نماد یافت نشد');
    if (inst.assetType !== AssetType.STOCK && inst.assetType !== AssetType.FUND && inst.assetType !== AssetType.GOLD_ETF) {
      return { supported: false };
    }

    const [bar, snap, flows, monthly, statements, history] = await Promise.all([
      this.prisma.priceBar.findFirst({
        where: { instrumentId },
        orderBy: { tradeDate: 'desc' },
        select: { tradeDate: true, lastPrice: true, closePrice: true, volume: true, eps: true, pe: true, raw: true },
      }),
      this.prisma.instrumentMarketSnap.findUnique({ where: { instrumentId } }),
      this.prisma.clientTypeDaily.findMany({
        where: { instrumentId },
        orderBy: { tradeDate: 'desc' },
        take: 60,
      }),
      this.prisma.monthlySale.findMany({
        where: { instrumentId },
        orderBy: [{ year: 'asc' }, { month: 'asc' }],
        take: 24,
      }),
      this.prisma.financialStatement.findMany({
        where: { instrumentId, analysisStatus: 'done' },
        orderBy: [{ periodEndKey: 'asc' }, { createdAt: 'asc' }],
        select: { periodEndFa: true, periodMonths: true, figures: true, reportType: true },
        take: 16,
      }),
      this.prisma.priceBar.findMany({
        where: { instrumentId },
        orderBy: { tradeDate: 'desc' },
        take: 280,
        select: { tradeDate: true, closePrice: true, lastPrice: true, volume: true },
      }),
    ]);

    const day = dayBoardFromRaw(bar?.raw, { last: bar?.lastPrice, close: bar?.closePrice, volume: bar?.volume });
    const price = day.close ?? day.last;
    const marketCapRial = price && snap?.shares ? price * snap.shares : null;
    const forwardPe = price && snap?.estimatedEps && snap.estimatedEps > 0 ? price / snap.estimatedEps : null;
    const flowRows = [...flows].reverse();
    const latestFlow = flowRows.length ? flowRows[flowRows.length - 1] : null;
    const chronological = [...history].reverse();
    const lastClose = chronological.length
      ? chronological[chronological.length - 1].closePrice ?? chronological[chronological.length - 1].lastPrice
      : null;

    const quarterly = statements.map((row) => {
      const figures = normalizeFigures(row.figures);
      const ratios = computeRatios(figures, row.periodMonths, price);
      return {
        periodEndFa: row.periodEndFa,
        periodMonths: row.periodMonths,
        revenue: figures.revenue ?? null,
        netProfit: figures.netProfit ?? figures.netProfitParent ?? null,
        eps: figures.eps ?? null,
        operatingCashFlow: figures.operatingCashFlow ?? null,
        currentRatio: ratios.currentRatio,
        roe: ratios.roe,
        roa: ratios.roa,
        grossMargin: ratios.grossMargin,
        netMargin: ratios.netMargin,
        debtToEquity: ratios.debtToEquity,
      };
    });
    const latestQ = quarterly.length ? quarterly[quarterly.length - 1] : null;

    return {
      supported: true,
      asOf: bar?.tradeDate ?? null,
      day,
      snap: snap
        ? {
            shares: snap.shares,
            estimatedEps: snap.estimatedEps,
            epsValue: snap.epsValue,
            sectorPe: snap.sectorPe,
            psr: snap.psr,
            sectorFa: snap.sectorFa,
            minYear: snap.minYear,
            maxYear: snap.maxYear,
            avgMonthVolume: snap.avgMonthVolume,
            priceMinAllowed: snap.priceMinAllowed,
            priceMaxAllowed: snap.priceMaxAllowed,
          }
        : null,
      marketCapRial,
      forwardPe,
      boardEps: bar?.eps ?? null,
      boardPe: bar?.pe ?? null,
      returns: periodReturns(chronological, lastClose),
      volumeSeries: chronological.slice(-60).map((row) => ({
        tradeDate: row.tradeDate,
        volume: row.volume,
        close: row.closePrice ?? row.lastPrice,
      })),
      clientType: latestFlow
        ? {
            tradeDate: latestFlow.tradeDate,
            buyIVolume: latestFlow.buyIVolume,
            buyNVolume: latestFlow.buyNVolume,
            sellIVolume: latestFlow.sellIVolume,
            sellNVolume: latestFlow.sellNVolume,
            buyICount: latestFlow.buyICount,
            sellICount: latestFlow.sellICount,
            realFlowRial: realMoneyFlowRial(latestFlow, price),
            buyPower:
              latestFlow.buyICount && latestFlow.sellICount && latestFlow.buyIVolume != null && latestFlow.sellIVolume != null
                ? latestFlow.buyIVolume / latestFlow.buyICount / (latestFlow.sellIVolume / latestFlow.sellICount)
                : null,
          }
        : null,
      flowSeries: flowRows.map((row) => ({
        tradeDate: row.tradeDate,
        realFlowRial: realMoneyFlowRial(row, price),
      })),
      monthly: monthly.map((row) => ({
        year: row.year,
        month: row.month,
        salesMillionRial: row.salesMillionRial,
        titleFa: row.titleFa,
      })),
      quarterly,
      latestRatios: latestQ
        ? {
            currentRatio: latestQ.currentRatio,
            roe: latestQ.roe,
            roa: latestQ.roa,
            grossMargin: latestQ.grossMargin,
            netMargin: latestQ.netMargin,
            debtToEquity: latestQ.debtToEquity,
          }
        : null,
    };
  }
}

function periodReturns(
  bars: Array<{ closePrice: number | null; lastPrice: number | null }>,
  last: number | null,
) {
  const spans: Array<[string, number]> = [
    ['روز', 1],
    ['هفته', 5],
    ['ماه', 22],
    ['سه‌ماه', 66],
    ['شش‌ماه', 132],
    ['سال', 250],
  ];
  return spans.map(([labelFa, days]) => {
    const prev = bars.length > days ? bars[bars.length - 1 - days] : null;
    const base = prev ? prev.closePrice ?? prev.lastPrice : null;
    const pct = last && base && base > 0 ? ((last - base) / base) * 100 : null;
    return { labelFa, pct };
  });
}
