import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { encryptSecret, decryptSecret } from '../common/secret-box';
import { encryptionKey } from '../common/app-secrets';
import { tehranDateKey } from '../news/tehran-date';

const CONFIG_ID = 'default';
const MAX_IRAN_MACRO = 7;
const MAX_IRAN_OPPORTUNITY = 3;
const MAX_WORLD = 5;

export type IranIngestItem = {
  titleFa: string;
  summaryFa: string;
  marketImpactFa?: string;
  impactDirection?: string;
  relevanceScore?: number;
  sectorsFa?: string;
  category?: string;
  opportunityKind?: string;
  participateHowFa?: string;
  deadlineFa?: string;
  officialSourceFa?: string;
};

export type IranIngestBody = {
  summaryFa?: string;
  sourceNoteFa?: string;
  items: IranIngestItem[];
};

export type WorldIngestItem = {
  titleFa: string;
  summaryFa: string;
  assetImpactFa?: string;
  iranImpactFa?: string;
  assetsFa?: string;
  impactDirection?: string;
  relevanceScore?: number;
  sourceHintFa?: string;
};

export type WorldIngestBody = {
  summaryFa?: string;
  sourceNoteFa?: string;
  items: WorldIngestItem[];
};

function clean(value: string | undefined, max: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function sameTitle(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function direction(value: string | undefined, allowed: string[]): string | null {
  const raw = clean(value, 20).toLowerCase();
  return allowed.includes(raw) ? raw : null;
}

function score(value: number | undefined): number | null {
  if (value == null || Number.isNaN(Number(value))) return null;
  return Math.min(10, Math.max(0, Math.round(Number(value) * 10) / 10));
}

function keysMatch(stored: string, given: string): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(given);
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

@Injectable()
export class NewsIngestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
  ) {}

  async adminView() {
    const key = await this.readKey();
    return {
      hasKey: Boolean(key),
      apiKey: key,
      updatedAt: await this.updatedAt(),
    };
  }

  async generateKey() {
    const apiKey = randomBytes(32).toString('base64url');
    await this.writeKey(apiKey);
    return { apiKey, hasKey: true };
  }

  async saveKey(apiKey: string) {
    const trimmed = apiKey.trim();
    if (trimmed.length < 16) throw new BadRequestException('کلید باید دست‌کم ۱۶ نویسه باشد');
    await this.writeKey(trimmed);
    return { apiKey: trimmed, hasKey: true };
  }

  async assertKey(given: string | undefined) {
    const stored = await this.readKey();
    if (!stored) throw new UnauthorizedException('کلید API هنوز در تنظیمات ساخته نشده است');
    if (!given || !keysMatch(stored, given.trim())) {
      throw new UnauthorizedException('کلید API نامعتبر است');
    }
  }

  /** خبرهای امروز را به صفحهٔ اخبار ایران اضافه می‌کند؛ عنوان تکراری رد می‌شود */
  async ingestIran(body: IranIngestBody) {
    const ownerId = await this.users.getAdminUserId();
    if (!ownerId) throw new BadRequestException('مدیر سیستم برای ذخیرهٔ خبر پیدا نشد');
    const newsDateKey = tehranDateKey();
    const batch = await this.prisma.economicNewsBatch.upsert({
      where: { userId_newsDateKey: { userId: ownerId, newsDateKey } },
      create: {
        userId: ownerId,
        newsDateKey,
        summaryFa: clean(body.summaryFa, 2000) || null,
        sourceNoteFa: clean(body.sourceNoteFa, 600) || null,
      },
      update: {},
      include: { items: { select: { titleFa: true, category: true } } },
    });
    if (!batch.summaryFa && clean(body.summaryFa, 2000)) {
      await this.prisma.economicNewsBatch.update({
        where: { id: batch.id },
        data: { summaryFa: clean(body.summaryFa, 2000) },
      });
    }
    if (!batch.sourceNoteFa && clean(body.sourceNoteFa, 600)) {
      await this.prisma.economicNewsBatch.update({
        where: { id: batch.id },
        data: { sourceNoteFa: clean(body.sourceNoteFa, 600) },
      });
    }

    const seen = new Set(batch.items.map((item) => sameTitle(item.titleFa)));
    let macros = batch.items.filter((item) => item.category !== 'opportunity').length;
    let opportunities = batch.items.filter((item) => item.category === 'opportunity').length;
    const nextOrder = batch.items.length;
    const rows = [];
    let skipped = 0;
    for (const item of body.items) {
      const titleFa = clean(item.titleFa, 220);
      const summaryFa = clean(item.summaryFa, 2000);
      const key = sameTitle(titleFa);
      if (!titleFa || !summaryFa || seen.has(key)) {
        skipped += 1;
        continue;
      }
      const isOpportunity = (item.category ?? '').toLowerCase() === 'opportunity';
      if (isOpportunity) {
        if (opportunities >= MAX_IRAN_OPPORTUNITY) {
          skipped += 1;
          continue;
        }
        opportunities += 1;
      } else if (macros >= MAX_IRAN_MACRO) {
        skipped += 1;
        continue;
      } else {
        macros += 1;
      }
      seen.add(key);
      rows.push({
        batchId: batch.id,
        userId: ownerId,
        titleFa,
        summaryFa,
        marketImpactFa: clean(item.marketImpactFa, 1200) || null,
        impactDirection: direction(item.impactDirection, ['bullish', 'bearish', 'neutral', 'mixed']),
        relevanceScore: score(item.relevanceScore),
        sectorsFa: clean(item.sectorsFa, 300) || null,
        xSourceHintFa: clean(item.officialSourceFa, 200) || null,
        category: isOpportunity ? 'opportunity' : 'macro',
        opportunityKind: isOpportunity ? clean(item.opportunityKind, 40) || 'other' : null,
        participateHowFa: clean(item.participateHowFa, 1200) || null,
        deadlineFa: clean(item.deadlineFa, 120) || null,
        officialSourceFa: clean(item.officialSourceFa, 200) || null,
        isRetailActionable: isOpportunity,
        sortOrder: nextOrder + rows.length,
      });
    }
    if (rows.length) await this.prisma.economicNewsItem.createMany({ data: rows });
    return { ok: true, dateKey: newsDateKey, inserted: rows.length, skipped };
  }

  /** خبر کلان جهان را ذخیره می‌کند تا در صفحهٔ اقتصاد دنیا دیده شود */
  async ingestWorld(body: WorldIngestBody) {
    const dateKey = tehranDateKey();
    const fetchedAt = new Date();
    const existing = await this.prisma.worldMacroNews.findMany({
      where: { dateKey },
      select: { titleFa: true },
    });
    const seen = new Set(existing.map((item) => sameTitle(item.titleFa)));
    const rows = [];
    let skipped = 0;
    for (const item of body.items) {
      const titleFa = clean(item.titleFa, 220);
      const summaryFa = clean(item.summaryFa, 2000);
      const key = sameTitle(titleFa);
      if (!titleFa || summaryFa.length < 10 || seen.has(key)) {
        skipped += 1;
        continue;
      }
      if (existing.length + rows.length >= MAX_WORLD) {
        skipped += 1;
        continue;
      }
      seen.add(key);
      rows.push({
        dateKey,
        titleFa,
        summaryFa,
        assetImpactFa: clean(item.assetImpactFa, 1200) || null,
        iranImpactFa: clean(item.iranImpactFa, 1200) || null,
        assetsFa: clean(item.assetsFa, 300) || null,
        impactDirection: direction(item.impactDirection, ['bullish', 'bearish', 'neutral', 'mixed']),
        relevanceScore: score(item.relevanceScore),
        sourceHintFa: clean(item.sourceHintFa, 200) || null,
        sortOrder: rows.length,
        fetchedAt,
      });
    }
    if (rows.length) await this.prisma.worldMacroNews.createMany({ data: rows });
    const summaryFa = clean(body.summaryFa, 2000);
    const sourceNoteFa = clean(body.sourceNoteFa, 600);
    if (summaryFa || sourceNoteFa) {
      await this.prisma.worldMarketRefresh
        .update({
          where: { id: 'latest' },
          data: {
            ...(summaryFa ? { xSummaryFa: summaryFa } : {}),
            ...(sourceNoteFa ? { xSourceNoteFa: sourceNoteFa } : {}),
          },
        })
        .catch(() => undefined);
    }
    return { ok: true, dateKey, inserted: rows.length, skipped };
  }

  private async readKey(): Promise<string> {
    const row = await this.prisma.newsIngestConfig.findUnique({ where: { id: CONFIG_ID } });
    if (!row?.apiKeyEncrypted) return '';
    try {
      return decryptSecret(encryptionKey(), row.apiKeyEncrypted).trim();
    } catch {
      return '';
    }
  }

  private async writeKey(apiKey: string) {
    const apiKeyEncrypted = encryptSecret(encryptionKey(), apiKey);
    await this.prisma.newsIngestConfig.upsert({
      where: { id: CONFIG_ID },
      create: { id: CONFIG_ID, apiKeyEncrypted },
      update: { apiKeyEncrypted },
    });
  }

  private async updatedAt(): Promise<Date | null> {
    const row = await this.prisma.newsIngestConfig.findUnique({
      where: { id: CONFIG_ID },
      select: { updatedAt: true },
    });
    return row?.updatedAt ?? null;
  }
}
