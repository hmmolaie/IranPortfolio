import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import { SOCIAL_NETWORK_LABEL_FA, replaceSocialNetworkBrandFa } from '../llm/social-source-wording';
import { UsersService } from '../users/users.service';
import { LessonsService } from '../lessons/lessons.service';
import { daysAgoDateKey, tehranDateFa, tehranDateKey, tehranHour, tehranTimeParts } from './tehran-date';
import { isRefreshSlot, readRefreshSchedule, saveRefreshSchedule } from '../content-refresh/refresh-schedule';

const MAX_MACRO_ITEMS = 7;
const MAX_OPPORTUNITY_ITEMS = 3;

type NewsLlmItem = {
  titleFa: string;
  summaryFa: string;
  marketImpactFa?: string;
  impactDirection?: string;
  relevanceScore?: number;
  sectorsFa?: string;
  xSourceHintFa?: string;
  accountNameFa?: string;
  originalLanguage?: string;
  category?: string;
  opportunityKind?: string;
  participateHowFa?: string;
  deadlineFa?: string;
  officialSourceFa?: string;
  isRetailActionable?: boolean;
};

type NewsLlmOut = {
  analysisSummaryFa: string;
  sourceNoteFa?: string;
  items: NewsLlmItem[];
};

@Injectable()
export class NewsService {
  private readonly logger = new Logger(NewsService.name);
  private refreshInFlight = false;
  private llmRefresh: Promise<unknown> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly users: UsersService,
    private readonly lessons: LessonsService,
  ) {}

  /** خلاصهٔ گزارش‌های کلان ذخیره‌شده در درس‌آموخته‌های مدیر، برای صفحهٔ اخبار */
  async macroReports() {
    const ownerId = await this.users.getAdminUserId();
    if (!ownerId) return [];
    return this.lessons.listMacroReports(ownerId);
  }

  /** PDF یا نشانی گزارش کلان را به مدل می‌دهد و درس‌ها را برای مدیر ذخیره می‌کند */
  ingestMacroReport(userId: string, file: Express.Multer.File | undefined, sourceUrl?: string) {
    return this.ownerId(userId).then((ownerId) => this.lessons.ingestMacroReport(ownerId, { file, sourceUrl }));
  }

  private async ownerId(userId: string): Promise<string> {
    return (await this.users.getAdminUserId()) ?? userId;
  }

  getRefreshSchedule() {
    return readRefreshSchedule(this.prisma);
  }

  saveRefreshSchedule(data: {
    iranNewsHour: number;
    iranNewsMinute: number;
    worldHour: number;
    worldMinute: number;
    marketHour: number;
    marketMinute: number;
    spotIntervalHours: number;
    codalHour: number;
    codalMinute: number;
  }) {
    return saveRefreshSchedule(this.prisma, data);
  }

  /** هر دقیقه با ساعت ذخیره‌شده مقایسه می‌شود. فقط همان دقیقه، یک فراخوانی. */
  @Cron('* * * * *', { timeZone: 'Asia/Tehran', name: 'economic-news-tick' })
  async scheduledRefresh() {
    const schedule = await readRefreshSchedule(this.prisma);
    const now = tehranTimeParts();
    const slot = isRefreshSlot(
      now.hour * 60 + now.minute,
      schedule.iranNewsHour * 60 + schedule.iranNewsMinute,
      false,
    );
    if (!slot) return;
    const label = `${String(schedule.iranNewsHour).padStart(2, '0')}:${String(schedule.iranNewsMinute).padStart(2, '0')}`;
    this.logger.log(`بروزرسانی زمان‌بندی‌شده اخبار ایران (${label} تهران)`);
    await this.runScheduledRefresh();
  }

  private async runScheduledRefresh() {
    if (this.refreshInFlight) {
      this.logger.log('کرون اخبار در حال اجراست؛ درخواست هم‌زمان رد شد');
      return;
    }
    this.refreshInFlight = true;
    try {
      const adminId = await this.users.getAdminUserId();
      if (!adminId) {
        this.logger.warn('کاربر admin یافت نشد؛ کرون اخبار رد شد');
        return;
      }
      const newsDateKey = tehranDateKey();
      const existing = await this.prisma.economicNewsBatch.findUnique({
        where: { userId_newsDateKey: { userId: adminId, newsDateKey } },
        include: { _count: { select: { items: true } } },
      });
      if (existing) {
        this.logger.log(`اخبار ${newsDateKey} امروز یک‌بار انجام شده؛ مدل دوباره خوانده نشد`);
        return;
      }
      try {
        await this.prisma.economicNewsBatch.create({
          data: { userId: adminId, newsDateKey },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          this.logger.log(`اخبار ${newsDateKey} هم‌زمان ثبت شد؛ فراخوانی دوم انجام نشد`);
          return;
        }
        throw e;
      }
      this.logger.log(`خواندن اخبار ${newsDateKey} از مدل (ساعت تهران ${tehranHour()})`);
      const batch = await this.readNewsFromModel(adminId, newsDateKey, false);
      const n = batch?.items?.length ?? 0;
      this.logger.log(`کرون اخبار ${newsDateKey}: ${n} خبر ذخیره شد`);
    } catch (e) {
      this.logger.error(`کرون اخبار ناموفق: ${(e as Error).message}`);
    } finally {
      this.refreshInFlight = false;
    }
  }

  /** اخبار مشترک پلتفرم (ذخیره‌شده توسط admin) */
  private async platformOwnerId(fallbackUserId: string) {
    return (await this.users.getAdminUserId()) ?? fallbackUserId;
  }

  async list(userId: string, days = 14) {
    const ownerId = await this.platformOwnerId(userId);
    const since = daysAgoDateKey(days);
    const batches = await this.prisma.economicNewsBatch.findMany({
      where: { userId: ownerId, newsDateKey: { gte: since } },
      orderBy: { newsDateKey: 'desc' },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    const lastRefresh = await this.prisma.economicNewsBatch.findFirst({
      where: { userId: ownerId },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });
    return {
      todayKey: tehranDateKey(),
      todayLabelFa: tehranDateFa(),
      lastRefreshAt: lastRefresh?.updatedAt ?? null,
      batches,
    };
  }

  async refresh(userId: string, opts?: { persistEmpty?: boolean; force?: boolean }) {
    const ownerId = await this.platformOwnerId(userId);
    const newsDateKey = tehranDateKey();
    const persistEmpty = opts?.persistEmpty !== false;
    if (!opts?.force) {
      const stored = await this.prisma.economicNewsBatch.findUnique({
        where: { userId_newsDateKey: { userId: ownerId, newsDateKey } },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      if (stored) {
        this.logger.log(`اخبار ${newsDateKey} از ذخیره خوانده شد؛ مدل دوباره صدا زده نشد`);
        return stored;
      }
      if (this.llmRefresh) {
        await this.llmRefresh.catch(() => undefined);
        const again = await this.prisma.economicNewsBatch.findUnique({
          where: { userId_newsDateKey: { userId: ownerId, newsDateKey } },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        });
        if (again && again.items.length > 0) return again;
      }
    }
    const task = this.readNewsFromModel(ownerId, newsDateKey, persistEmpty);
    this.llmRefresh = task;
    try {
      return await task;
    } finally {
      if (this.llmRefresh === task) this.llmRefresh = null;
    }
  }

  private async readNewsFromModel(ownerId: string, newsDateKey: string, persistEmpty: boolean) {
    const includeItems = { items: { orderBy: { sortOrder: 'asc' as const } } };
    const recentBatches = await this.prisma.economicNewsBatch.findMany({
      where: { userId: ownerId },
      orderBy: { newsDateKey: 'desc' },
      take: 3,
      include: { items: { orderBy: { relevanceScore: 'desc' }, take: 8 } },
    });
    const recentHeadlines = recentBatches.map((b) => ({
      date: b.newsDateKey,
      topItems: b.items.map((i) => i.titleFa),
    }));

    const newsOut = await this.runGrokSearch(ownerId, {
      todayTehran: newsDateKey,
      todayLabelFa: tehranDateFa(),
      maxMacroItems: MAX_MACRO_ITEMS,
      maxOpportunityItems: MAX_OPPORTUNITY_ITEMS,
      recentHeadlinesToAvoidRepeat: recentHeadlines,
      instruction:
        'در یک پاسخ هر دو دسته را بده. حداکثر ۷ خبر اثرگذار بر اقتصاد ایران با category برابر macro و حداکثر ۳ فرصت سرمایه‌گذاری با category برابر opportunity. در کل فضای شبکه اجتماعی به هر زبانی بگرد و همه را فارسی بنویس. تکراری نسبت به recentHeadlinesToAvoidRepeat نده. در متن فارسی خروجی نام X یا توییتر ننویس؛ فقط بگو شبکه اجتماعی.',
    });

    const split = this.splitNewsItems(newsOut.items);
    const macros = split.macros;
    const opportunities = split.opportunities;
    const items = [...macros, ...opportunities];
    const analysisSummaryFa = replaceSocialNetworkBrandFa((newsOut.analysisSummaryFa ?? '').trim());
    const sourceNoteFa = replaceSocialNetworkBrandFa((newsOut.sourceNoteFa ?? '').trim()) || null;

    const existing = await this.prisma.economicNewsBatch.findUnique({
      where: { userId_newsDateKey: { userId: ownerId, newsDateKey } },
    });

    if (!items.length && !persistEmpty) {
      this.logger.warn(`مدل برای ${newsDateKey} خبری برنگرداند؛ ذخیره نشد`);
      return existing
        ? this.prisma.economicNewsBatch.findUnique({
            where: { id: existing.id },
            include: includeItems,
          })
        : null;
    }

    if (existing) {
      await this.prisma.economicNewsItem.deleteMany({ where: { batchId: existing.id } });
      await this.prisma.economicNewsBatch.update({
        where: { id: existing.id },
        data: {
          summaryFa: analysisSummaryFa || null,
          sourceNoteFa,
        },
      });
      await this.createItems(existing.id, ownerId, items);
      return this.prisma.economicNewsBatch.findUnique({
        where: { id: existing.id },
        include: includeItems,
      });
    }

    const batch = await this.prisma.economicNewsBatch.create({
      data: {
        userId: ownerId,
        newsDateKey,
        summaryFa: analysisSummaryFa || null,
        sourceNoteFa,
      },
    });
    await this.createItems(batch.id, ownerId, items);
    return this.prisma.economicNewsBatch.findUnique({
      where: { id: batch.id },
      include: includeItems,
    });
  }

  /** اخبار اخیر برای پیشنهاد سبد — از مخزن مشترک admin (پیش‌فرض حدود یک ماه) */
  async getForPortfolioContext(userId: string, limit = 40, days = 30) {
    const ownerId = await this.platformOwnerId(userId);
    const since = daysAgoDateKey(days);
    return this.prisma.economicNewsItem.findMany({
      where: {
        userId: ownerId,
        batch: { newsDateKey: { gte: since } },
      },
      orderBy: [{ createdAt: 'desc' }, { relevanceScore: 'desc' }],
      take: limit,
      include: { batch: { select: { newsDateKey: true, summaryFa: true } } },
    });
  }

  private async runGrokSearch(
    ownerId: string,
    payload: Record<string, unknown>,
  ): Promise<NewsLlmOut> {
    const [newsSystem, opportunitySystem] = await Promise.all([
      this.llm.getSystemPrompt(ownerId, 'economic_news_refresh'),
      this.llm.getSystemPrompt(ownerId, 'economic_opportunity_refresh'),
    ]);
    const system = `${newsSystem}

در همین یک پاسخ، فرصت‌های سرمایه‌گذاری را هم بیاور. درخواست جداگانه‌ای در کار نیست.
${opportunitySystem}

خروجی فقط یک JSON است. آرایه items هر دو دسته را با هم دارد: حداکثر ${MAX_MACRO_ITEMS} مورد با category برابر macro و حداکثر ${MAX_OPPORTUNITY_ITEMS} مورد با category برابر opportunity.`;
    const newsDateKey = tehranDateKey();
    try {
      const out = await this.llm.chatJson<NewsLlmOut>(
        'economic_news_refresh',
        system,
        JSON.stringify(payload, null, 2),
        ownerId,
        {
          once: true,
          errorLogOnly: true,
          preferGrok: true,
          liveSearch: {
            x: true,
            web: false,
            fromDate: daysAgoDateKey(3),
            toDate: newsDateKey,
          },
        },
      );
      return {
        analysisSummaryFa: (out.analysisSummaryFa ?? '').trim(),
        sourceNoteFa: (out.sourceNoteFa ?? '').trim() || undefined,
        items: Array.isArray(out.items) ? out.items : [],
      };
    } catch (e) {
      this.logger.warn(`اخبار ایران ناموفق: ${(e as Error).message.slice(0, 180)}`);
      return {
        analysisSummaryFa: '',
        items: [],
      };
    }
  }

  private splitNewsItems(raw: NewsLlmItem[]): { macros: NewsLlmItem[]; opportunities: NewsLlmItem[] } {
    const macros: NewsLlmItem[] = [];
    const opportunities: NewsLlmItem[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      const cleaned = this.cleanItem(item);
      if (!cleaned) continue;
      const key = cleaned.titleFa.replace(/\s+/g, ' ').trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const kind = (cleaned.category ?? '').trim().toLowerCase();
      const isOpportunity = kind === 'opportunity' || Boolean(cleaned.opportunityKind);
      if (isOpportunity) {
        if (opportunities.length >= MAX_OPPORTUNITY_ITEMS) continue;
        opportunities.push({
          ...cleaned,
          category: 'opportunity',
          isRetailActionable: cleaned.isRetailActionable !== false,
        });
        continue;
      }
      if (macros.length >= MAX_MACRO_ITEMS) continue;
      macros.push({ ...cleaned, category: 'macro', isRetailActionable: false });
    }
    return { macros, opportunities };
  }

  private cleanItem(item: NewsLlmItem): NewsLlmItem | null {
    const titleFa = replaceSocialNetworkBrandFa((item.titleFa ?? '').replace(/\s+/g, ' ').trim()).slice(0, 220);
    const summaryFa = replaceSocialNetworkBrandFa((item.summaryFa ?? '').replace(/\s+/g, ' ').trim()).slice(
      0,
      2000,
    );
    if (!titleFa && !summaryFa) return null;
    const blob = `${titleFa} ${summaryFa} ${item.marketImpactFa ?? ''}`;
    if (/macroSnapshot|bitpin|TSETMC/i.test(blob)) return null;
    const hint = replaceSocialNetworkBrandFa(
      [item.xSourceHintFa, item.accountNameFa]
        .map((s) => (s ?? '').trim())
        .filter(Boolean)
        .join(' · '),
    );
    return {
      ...item,
      titleFa: titleFa || summaryFa.slice(0, 80),
      summaryFa: summaryFa || titleFa,
      marketImpactFa: item.marketImpactFa
        ? replaceSocialNetworkBrandFa(item.marketImpactFa)
        : item.marketImpactFa,
      participateHowFa: item.participateHowFa
        ? replaceSocialNetworkBrandFa(item.participateHowFa)
        : item.participateHowFa,
      xSourceHintFa: hint || item.officialSourceFa?.trim() || SOCIAL_NETWORK_LABEL_FA,
    };
  }

  private async createItems(batchId: string, userId: string, items: NewsLlmItem[]) {
    if (!items.length) return;
    await this.prisma.economicNewsItem.createMany({
      data: items.map((item, idx) => ({
        batchId,
        userId,
        titleFa: item.titleFa?.trim() || `خبر ${idx + 1}`,
        summaryFa: item.summaryFa?.trim() || '',
        marketImpactFa: item.marketImpactFa?.trim() || null,
        impactDirection: this.normalizeDirection(item.impactDirection),
        relevanceScore: this.clampRelevance(item.relevanceScore),
        sectorsFa: item.sectorsFa?.trim() || null,
        xSourceHintFa: item.xSourceHintFa?.trim() || null,
        category: this.normalizeCategory(item.category, item.isRetailActionable),
        opportunityKind: this.normalizeOpportunityKind(item.opportunityKind),
        participateHowFa: item.participateHowFa?.trim() || null,
        deadlineFa: item.deadlineFa?.trim() || null,
        officialSourceFa: item.officialSourceFa?.trim() || null,
        isRetailActionable:
          Boolean(item.isRetailActionable) ||
          this.normalizeCategory(item.category, item.isRetailActionable) === 'opportunity',
        sortOrder: idx,
      })),
    });
  }

  private normalizeDirection(dir?: string): string | null {
    if (!dir) return null;
    const d = dir.toLowerCase().trim();
    if (['bullish', 'bearish', 'neutral', 'mixed'].includes(d)) return d;
    if (/مثبت|صعود/.test(dir)) return 'bullish';
    if (/منفی|نزول/.test(dir)) return 'bearish';
    return 'neutral';
  }

  private normalizeCategory(cat?: string, actionable?: boolean): string | null {
    const c = (cat ?? '').toLowerCase().trim();
    if (c === 'opportunity' || c === 'فرصت') return 'opportunity';
    if (c === 'macro' || c === 'کلان') return 'macro';
    if (actionable) return 'opportunity';
    return 'macro';
  }

  private normalizeOpportunityKind(kind?: string): string | null {
    if (!kind) return null;
    const k = kind.toLowerCase().trim();
    const allowed = [
      'ipo',
      'auto_sale',
      'coin_auction',
      'fx_auction',
      'arbitrage',
      'growth',
      'sukuk',
      'housing',
      'fund',
      'deposit',
      'other',
    ];
    if (allowed.includes(k)) return k;
    if (/عرضه.?اولیه|ipo/.test(k)) return 'ipo';
    if (/خودرو/.test(k)) return 'auto_sale';
    if (/سکه|حراج سکه/.test(k)) return 'coin_auction';
    if (/حراج.?ارز|حواله/.test(k)) return 'fx_auction';
    if (/آربیتراژ|arbitrage/.test(k)) return 'arbitrage';
    if (/رشد|مستعد/.test(k)) return 'growth';
    if (/صکوک|اوراق/.test(k)) return 'sukuk';
    if (/مسکن/.test(k)) return 'housing';
    if (/صندوق|etf/.test(k)) return 'fund';
    if (/سپرد|گواهی/.test(k)) return 'deposit';
    return 'other';
  }

  private clampRelevance(n?: number): number | null {
    const v = Number(n);
    if (Number.isNaN(v)) return null;
    return Math.min(10, Math.max(1, Math.round(v * 10) / 10));
  }
}
