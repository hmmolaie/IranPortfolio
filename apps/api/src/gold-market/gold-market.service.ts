import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { ObservedErrorService } from '../common/observed-error.service';
import { isRefreshSlot } from '../content-refresh/refresh-schedule';
import { LlmService } from '../llm/llm.service';
import { tehranDateKey, tehranTimeParts } from '../news/tehran-date';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { fetchYahooRecentCloses } from '../world-markets/yahoo-crypto';
import { COUNTRY_CODES, countryInfo } from './countries';
import { fetchEtfHistory } from './etf-holdings';
import { buildGoldView, type GoldRange } from './gold-view';
import { fetchImfSeries, goldSharePct, ouncesToTonnes, reservesToUsd } from './imf-gold';

const SCALES: GoldRange[] = ['day', 'week', 'month', 'year'];
const MISSING_FORECAST = 'پیش‌بینی در این بازه انجام نشده است.';

@Injectable()
export class GoldMarketService implements OnModuleInit {
  private readonly logger = new Logger(GoldMarketService.name);
  private inFlight = false;
  private warnedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly users: UsersService,
    private readonly observed: ObservedErrorService,
  ) {}

  onModuleInit() {
    setTimeout(() => {
      void this.catchUp();
    }, 25_000);
  }

  async schedule() {
    const row = await this.prisma.goldMarketConfig.findUnique({ where: { id: 'default' } });
    return { goldHour: row?.goldHour ?? 6, goldMinute: row?.goldMinute ?? 10 };
  }

  async saveSchedule(goldHour: number, goldMinute: number) {
    if (!Number.isInteger(goldHour) || goldHour < 0 || goldHour > 23 || !Number.isInteger(goldMinute) || goldMinute < 0 || goldMinute > 59) {
      throw new BadRequestException('ساعت بازار طلای جهانی نامعتبر است');
    }
    await this.prisma.goldMarketConfig.upsert({
      where: { id: 'default' },
      create: { id: 'default', goldHour, goldMinute },
      update: { goldHour, goldMinute },
    });
    return { goldHour, goldMinute };
  }

  @Cron('* * * * *', { timeZone: 'Asia/Tehran', name: 'gold-market-tick' })
  async scheduled() {
    try {
      const schedule = await this.schedule();
      const now = tehranTimeParts();
      const slot = isRefreshSlot(now.hour * 60 + now.minute, schedule.goldHour * 60 + schedule.goldMinute, true);
      if (!slot) return;
      const today = await this.prisma.goldMarketDay.findUnique({ where: { dateKey: tehranDateKey() } });
      if (today?.ok) return;
      const label = `${String(schedule.goldHour).padStart(2, '0')}:${String(schedule.goldMinute).padStart(2, '0')}`;
      this.logger.log(`جمع‌آوری بازار طلای جهانی (${label} تهران)`);
      await this.refresh();
    } catch (e) {
      const nowMs = Date.now();
      if (nowMs - this.warnedAt < 3_600_000) return;
      this.warnedAt = nowMs;
      this.logger.warn(`زمان‌بندی بازار طلا: ${(e as Error).message.slice(0, 180)}`);
    }
  }

  async view(range: GoldRange) {
    const [months, days, etf, market, forecast] = await Promise.all([
      this.prisma.goldReserveMonth.findMany({
        select: {
          countryCode: true,
          countryFa: true,
          regionFa: true,
          period: true,
          tonnes: true,
          reservesExGoldUsd: true,
        },
      }),
      this.prisma.goldCountryDay.findMany({
        select: { dateKey: true, countryCode: true, tonnes: true },
        orderBy: { dateKey: 'asc' },
      }),
      this.prisma.goldEtfDay.findMany({
        select: { dateKey: true, holderKey: true, nameFa: true, tonnes: true },
        orderBy: { dateKey: 'asc' },
      }),
      this.prisma.goldMarketDay.findFirst({ orderBy: { dateKey: 'desc' } }),
      this.prisma.goldForecast.findUnique({
        where: { dateKey_scale: { dateKey: tehranDateKey(), scale: range } },
      }),
    ]);
    const built = buildGoldView({
      range,
      months,
      days,
      etf,
      priceUsdPerOz: market?.priceUsdPerOz ?? null,
      priceDate: market?.dateKey ?? null,
    });
    return {
      ...built,
      updatedAt: market?.dateKey ?? null,
      ok: market?.ok ?? false,
      forecastFa: forecast?.textFa?.trim() || null,
      forecastMissingFa: MISSING_FORECAST,
      disclaimerFa: 'این صفحه گزارش داده‌های عمومی است و توصیهٔ قطعی معامله نیست.',
    };
  }

  async refresh() {
    if (this.inFlight) return { ok: false, message: 'جمع‌آوری دیگری در جریان است.' };
    this.inFlight = true;
    const dateKey = tehranDateKey();
    const notes: string[] = [];
    try {
      const storedMonths = await this.prisma.goldReserveMonth.count();
      const since = storedMonths === 0 ? '2012-M01' : imfSince(18);
      const [gold, reserves] = await Promise.all([
        fetchImfSeries('RGV_REVS.FTO', since, COUNTRY_CODES),
        fetchImfSeries('RXF11_REVS.USD', since, COUNTRY_CODES).catch((e: Error) => {
          notes.push(`ذخایر بدون طلا خوانده نشد: ${e.message}`);
          return [];
        }),
      ]);
      const reserveUsd = new Map<string, number>();
      for (const point of reserves) {
        const usd = reservesToUsd(point.value);
        if (usd != null) reserveUsd.set(`${point.country}|${point.period}`, usd);
      }
      const monthRows: Prisma.GoldReserveMonthCreateManyInput[] = [];
      for (const point of gold) {
        const tonnes = ouncesToTonnes(point.value);
        if (tonnes == null) continue;
        const info = countryInfo(point.country);
        monthRows.push({
          countryCode: point.country,
          countryFa: info.fa,
          regionFa: info.region,
          period: point.period,
          tonnes,
          reservesExGoldUsd: reserveUsd.get(`${point.country}|${point.period}`) ?? null,
        });
      }
      if (!monthRows.length) throw new Error('هیچ ذخیرهٔ طلایی از صندوق بین‌المللی پول خوانده نشد.');
      await this.writeMonths(monthRows);
      const price = await this.latestGoldPrice();
      if (price == null) notes.push('قیمت یکسان اونس امروز خوانده نشد؛ سهم طلا خالی می‌ماند.');
      const snapshot = await this.writeToday(dateKey, price);
      const etfSince = storedMonths === 0 ? '2016-01-01' : shiftDate(dateKey, -40);
      const etf = await fetchEtfHistory(etfSince);
      if (etf.errors.length) notes.push(etf.errors.slice(0, 3).join(' | '));
      await this.writeEtf(etf.points);
      await this.writeForecast(dateKey, snapshot.worldTonnes, price);
      const message = notes.join(' ').slice(0, 1500);
      await this.prisma.goldMarketDay.upsert({
        where: { dateKey },
        create: {
          dateKey,
          priceUsdPerOz: price,
          worldTonnes: snapshot.worldTonnes,
          reporterCount: snapshot.reporterCount,
          ok: true,
          message,
        },
        update: {
          priceUsdPerOz: price,
          worldTonnes: snapshot.worldTonnes,
          reporterCount: snapshot.reporterCount,
          ok: true,
          message,
        },
      });
      return { ok: true, message: message || 'جمع‌آوری روزانه انجام شد.' };
    } catch (e) {
      const message = (e as Error).message || 'جمع‌آوری بازار طلا ناموفق بود.';
      await this.observed.record({ purpose: 'gold_market', message, detail: (e as Error).stack });
      await this.prisma.goldMarketDay.upsert({
        where: { dateKey },
        create: { dateKey, ok: false, message },
        update: { ok: false, message },
      });
      this.logger.warn(message);
      return { ok: false, message };
    } finally {
      this.inFlight = false;
    }
  }

  private async catchUp() {
    try {
      const count = await this.prisma.goldReserveMonth.count();
      if (count === 0) {
        this.logger.log('جدول طلای جهانی خالی است؛ جمع‌آوری اولیه');
        await this.refresh();
        return;
      }
      if (process.env.NODE_ENV !== 'production') return;
      const schedule = await this.schedule();
      const now = tehranTimeParts();
      if (now.hour * 60 + now.minute < schedule.goldHour * 60 + schedule.goldMinute) return;
      const today = await this.prisma.goldMarketDay.findUnique({ where: { dateKey: tehranDateKey() } });
      if (today?.ok) return;
      await this.refresh();
    } catch (e) {
      this.logger.warn(`جمع‌آوری اولیهٔ طلا: ${(e as Error).message.slice(0, 180)}`);
    }
  }

  private async writeMonths(rows: Prisma.GoldReserveMonthCreateManyInput[]) {
    for (let i = 0; i < rows.length; i += 40) {
      const slice = rows.slice(i, i + 40);
      await this.prisma.$transaction(
        slice.map((row) =>
          this.prisma.goldReserveMonth.upsert({
            where: { countryCode_period: { countryCode: row.countryCode, period: row.period } },
            create: row,
            update: {
              countryFa: row.countryFa,
              regionFa: row.regionFa,
              tonnes: row.tonnes,
              ...(row.reservesExGoldUsd != null ? { reservesExGoldUsd: row.reservesExGoldUsd } : {}),
            },
          }),
        ),
      );
    }
  }

  private async latestGoldPrice(): Promise<number | null> {
    const cfg = await this.prisma.worldSourceApiConfig.findUnique({ where: { id: 'default' } });
    const quoteUrl = cfg?.yahooQuoteUrl || 'https://query1.finance.yahoo.com/v7/finance/quote';
    const bars = await fetchYahooRecentCloses('GC=F', quoteUrl, '5d').catch(() => []);
    const last = bars.filter((bar) => bar.close > 0).at(-1);
    return last ? Math.round(last.close * 100) / 100 : null;
  }

  private async writeToday(dateKey: string, price: number | null) {
    const latest = await this.prisma.$queryRaw<
      Array<{ countryCode: string; tonnes: number; reservesExGoldUsd: number | null; period: string }>
    >`
      SELECT DISTINCT ON ("countryCode") "countryCode", tonnes, "reservesExGoldUsd", period
      FROM "GoldReserveMonth"
      ORDER BY "countryCode", period DESC
    `;
    let world = 0;
    let reporters = 0;
    for (let i = 0; i < latest.length; i += 40) {
      const slice = latest.slice(i, i + 40);
      await this.prisma.$transaction(
        slice.map((row) => {
          const tonnes = Number(row.tonnes);
          const reserves = row.reservesExGoldUsd == null ? null : Number(row.reservesExGoldUsd);
          if (tonnes > 0) {
            world += tonnes;
            reporters += 1;
          }
          return this.prisma.goldCountryDay.upsert({
            where: { dateKey_countryCode: { dateKey, countryCode: row.countryCode } },
            create: {
              dateKey,
              countryCode: row.countryCode,
              tonnes,
              sharePct: goldSharePct(tonnes, reserves, price),
              reservesExGoldUsd: reserves,
              reportedPeriod: row.period,
            },
            update: {
              tonnes,
              sharePct: goldSharePct(tonnes, reserves, price),
              reservesExGoldUsd: reserves,
              reportedPeriod: row.period,
            },
          });
        }),
      );
    }
    return { worldTonnes: Math.round(world * 100) / 100, reporterCount: reporters };
  }

  private async writeEtf(points: Array<{ dateKey: string; holderKey: string; nameFa: string; tonnes: number }>) {
    for (let i = 0; i < points.length; i += 40) {
      const slice = points.slice(i, i + 40);
      await this.prisma.$transaction(
        slice.map((row) =>
          this.prisma.goldEtfDay.upsert({
            where: { dateKey_holderKey: { dateKey: row.dateKey, holderKey: row.holderKey } },
            create: row,
            update: { nameFa: row.nameFa, tonnes: row.tonnes },
          }),
        ),
      );
    }
  }

  private async writeForecast(dateKey: string, worldTonnes: number, price: number | null) {
    const existing = await this.prisma.goldForecast.count({ where: { dateKey } });
    if (existing >= SCALES.length) return;
    const adminId = await this.users.getAdminUserId();
    if (!adminId) return;
    const top = await this.prisma.goldCountryDay.findMany({
      where: { dateKey },
      orderBy: { tonnes: 'desc' },
      take: 8,
    });
    const system = await this.llm.getSystemPrompt(adminId, 'gold_market_forecast');
    const user = [
      `تاریخ جمع‌آوری: ${dateKey}`,
      `جمع ذخیرهٔ رسمی خوانده‌شده: ${worldTonnes} تن`,
      price != null ? `قیمت یکسان اونس: ${price} دلار` : 'قیمت یکسان اونس امروز موجود نیست',
      'هشت کشور بالای جدول:',
      ...top.map((row) => {
        const share = row.sharePct == null ? 'سهم نامشخص' : `سهم ${row.sharePct} درصد`;
        return `${countryInfo(row.countryCode).fa}: ${row.tonnes} تن، ${share}، ماه گزارش ${row.reportedPeriod}`;
      }),
      'فقط با همین عددها حرف بزن. عدد تازه نساز. اگر برای مقیاسی چیزی نمی‌دانی همان کلید را خالی بگذار.',
    ].join('\n');
    try {
      const content = await this.llm.chatText('gold_market_forecast', system, user, adminId);
      const parsed = parseForecast(content);
      for (const scale of SCALES) {
        const textFa = parsed[scale];
        if (!textFa) continue;
        await this.prisma.goldForecast.upsert({
          where: { dateKey_scale: { dateKey, scale } },
          create: { dateKey, scale, textFa },
          update: { textFa },
        });
      }
    } catch (e) {
      this.logger.warn(`پیش‌بینی طلا ساخته نشد: ${(e as Error).message.slice(0, 180)}`);
    }
  }
}

function imfSince(monthsBack: number): string {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - monthsBack);
  return `${date.getUTCFullYear()}-M${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shiftDate(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseForecast(content: string): Partial<Record<GoldRange, string>> {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) return {};
  try {
    const json = JSON.parse(content.slice(start, end + 1)) as Record<string, unknown>;
    const out: Partial<Record<GoldRange, string>> = {};
    for (const scale of SCALES) {
      const text = typeof json[scale] === 'string' ? json[scale].trim() : '';
      if (text.length >= 20) out[scale] = text;
    }
    return out;
  } catch {
    return {};
  }
}
