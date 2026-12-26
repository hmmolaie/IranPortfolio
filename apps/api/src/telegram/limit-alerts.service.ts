import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AssetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { tehranDateKey } from '../news/tehran-date';
import { unitAvgBuyPrice } from '../portfolios/buy-price';
import {
  DEFAULT_LIMIT_PCT,
  effectiveLimitPct,
  limitApplies,
  limitSignal,
} from '../portfolios/limit-signal';
import { TelegramService } from './telegram.service';

/**
 * وقتی قیمت سهم به حد سود یا حد ضرر برسد، اگر حساب به تلگرام وصل باشد
 * برای هر سهم در هر سبد و هر سمت فقط یک‌بار پیام فروش می‌فرستد.
 */
@Injectable()
export class LimitAlertsService {
  private readonly logger = new Logger(LimitAlertsService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  @Cron('*/30 22-23 * * *', { timeZone: 'Asia/Tehran', name: 'limit-alerts' })
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (e) {
      this.logger.warn(`هشدار حد سود و ضرر: ${(e as Error).message.slice(0, 300)}`);
    } finally {
      this.running = false;
    }
  }

  private async run() {
    const latest = await this.prisma.priceBar.findFirst({
      where: { instrument: { assetType: AssetType.STOCK } },
      orderBy: { tradeDate: 'desc' },
      select: { tradeDate: true },
    });
    if (!latest) return;
    if (latest.tradeDate.toISOString().slice(0, 10) !== tehranDateKey()) return;

    const profiles = await this.prisma.userProfile.findMany({
      where: { telegramChatId: { not: null }, user: { isActive: true } },
      select: { userId: true, telegramChatId: true, stopLossPct: true, takeProfitPct: true },
    });
    if (!profiles.length) return;

    for (const profile of profiles) {
      try {
        await this.notifyUser(profile);
      } catch (e) {
        this.logger.warn(`هشدار حد برای ${profile.userId}: ${(e as Error).message.slice(0, 200)}`);
      }
    }
  }

  private async notifyUser(profile: {
    userId: string;
    telegramChatId: string | null;
    stopLossPct: number;
    takeProfitPct: number;
  }) {
    if (!profile.telegramChatId) return;
    const portfolios = await this.prisma.portfolio.findMany({
      where: { userId: profile.userId },
      select: {
        id: true,
        name: true,
        snapshots: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            items: {
              select: {
                symbol: true,
                assetType: true,
                instrumentId: true,
                avgBuyPrice: true,
                unitPrice: true,
                quantity: true,
                amountRial: true,
                stopLossPct: true,
                takeProfitPct: true,
              },
            },
          },
        },
      },
    });

    const heldKeys = new Set<string>();
    const hits: Array<{ portfolioId: string; portfolio: string; symbol: string; side: 'PROFIT' | 'LOSS'; line: string }> = [];
    const fa = (n: number) => n.toLocaleString('fa-IR', { maximumFractionDigits: 0 });

    for (const portfolio of portfolios) {
      for (const item of portfolio.snapshots[0]?.items ?? []) {
        if (!limitApplies(item.assetType, item.symbol) || !(Number(item.quantity) > 0)) continue;
        heldKeys.add(`${portfolio.id}|${item.symbol}`);
        const avg = unitAvgBuyPrice(item);
        const last = await this.lastPrice(item.instrumentId, item.symbol);
        const stop = effectiveLimitPct(item.stopLossPct, profile.stopLossPct ?? DEFAULT_LIMIT_PCT);
        const take = effectiveLimitPct(item.takeProfitPct, profile.takeProfitPct ?? DEFAULT_LIMIT_PCT);
        const signal = limitSignal(avg, last, stop, take);
        if (!signal || !avg || !last) continue;
        const side = signal === 'take' ? 'PROFIT' : 'LOSS';
        const already = await this.prisma.limitAlertLog.findUnique({
          where: {
            userId_portfolioId_symbol_side: {
              userId: profile.userId,
              portfolioId: portfolio.id,
              symbol: item.symbol,
              side,
            },
          },
          select: { id: true },
        });
        if (already) continue;
        const limitName = side === 'PROFIT' ? 'حد سود' : 'حد ضرر';
        const pct = side === 'PROFIT' ? take : stop;
        hits.push({
          portfolioId: portfolio.id,
          portfolio: portfolio.name,
          symbol: item.symbol,
          side,
          line: `• ${item.symbol} در سبد «${portfolio.name}» به ${limitName} ${pct.toLocaleString('fa-IR')}٪ رسیده است. میانگین خرید ${fa(avg)} و قیمت فعلی ${fa(last)} ریال. می‌توانید آن را بفروشید.`,
        });
      }
    }

    const stale = await this.prisma.limitAlertLog.findMany({
      where: { userId: profile.userId },
      select: { id: true, portfolioId: true, symbol: true },
    });
    const drop = stale.filter((row) => !heldKeys.has(`${row.portfolioId}|${row.symbol}`)).map((row) => row.id);
    if (drop.length) await this.prisma.limitAlertLog.deleteMany({ where: { id: { in: drop } } });

    if (!hits.length) return;
    await this.telegram.sendText(
      profile.telegramChatId,
      ['حد سود یا حد ضرر سبد شما', '', ...hits.map((hit) => hit.line), '', 'این پیام اطلاع‌رسانی است و توصیهٔ معامله نیست.'].join('\n'),
    );
    await this.prisma.limitAlertLog.createMany({
      data: hits.map((hit) => ({
        userId: profile.userId,
        portfolioId: hit.portfolioId,
        symbol: hit.symbol,
        side: hit.side,
      })),
      skipDuplicates: true,
    });
  }

  private async lastPrice(instrumentId: string | null, symbol: string): Promise<number | null> {
    const instrument = instrumentId
      ? await this.prisma.instrument.findUnique({
          where: { id: instrumentId },
          select: { priceBars: { orderBy: { tradeDate: 'desc' }, take: 1, select: { lastPrice: true, closePrice: true } } },
        })
      : await this.prisma.instrument.findFirst({
          where: { symbol },
          select: { priceBars: { orderBy: { tradeDate: 'desc' }, take: 1, select: { lastPrice: true, closePrice: true } } },
        });
    const bar = instrument?.priceBars[0];
    const price = bar?.lastPrice ?? bar?.closePrice ?? null;
    return price && price > 0 ? price : null;
  }
}
