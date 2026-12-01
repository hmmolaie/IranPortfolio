import { Injectable, NotFoundException } from '@nestjs/common';
import { AssetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { fetchCompanyProfile } from './company-profile';

const PROFILE_TYPES = new Set<AssetType>([AssetType.STOCK]);

export type CompanyProfileView = {
  applicable: boolean;
  activityFa: string | null;
  summaryFa: string | null;
  companyNameFa: string | null;
  sourceFa: string | null;
  fetchedAt: string | null;
  ok: boolean;
  messageFa: string | null;
};

@Injectable()
export class CompanyProfileService {
  private readonly pending = new Map<string, Promise<CompanyProfileView>>();

  constructor(private readonly prisma: PrismaService) {}

  /** اگر قبلاً ذخیره شده باشد همان را برمی‌گرداند و بورس را صدا نمی‌زند. */
  async get(instrumentId: string): Promise<CompanyProfileView> {
    const instrument = await this.load(instrumentId);
    if (!PROFILE_TYPES.has(instrument.assetType)) return emptyView();
    const stored = await this.prisma.instrumentProfile.findUnique({ where: { instrumentId } });
    if (stored) return toView(stored);
    const running = this.pending.get(instrumentId);
    if (running) return running;
    const job = this.fetchAndStore(instrument).finally(() => this.pending.delete(instrumentId));
    this.pending.set(instrumentId, job);
    return job;
  }

  /** فقط ادمین. حتی اگر ذخیرهٔ قبلی هست، معرفی را دوباره می‌خواند. */
  async refresh(instrumentId: string): Promise<CompanyProfileView> {
    const instrument = await this.load(instrumentId);
    if (!PROFILE_TYPES.has(instrument.assetType)) {
      throw new NotFoundException('برای این نوع دارایی معرفی شرکت وجود ندارد');
    }
    return this.fetchAndStore(instrument);
  }

  private async load(instrumentId: string) {
    const instrument = await this.prisma.instrument.findUnique({
      where: { id: instrumentId },
      select: { id: true, symbol: true, insCode: true, assetType: true },
    });
    if (!instrument) throw new NotFoundException('نماد یافت نشد');
    return instrument;
  }

  private async fetchAndStore(instrument: {
    id: string;
    symbol: string;
    insCode: string | null;
    assetType: AssetType;
  }): Promise<CompanyProfileView> {
    try {
      const draft = await fetchCompanyProfile({ symbol: instrument.symbol, insCode: instrument.insCode });
      const row = await this.prisma.instrumentProfile.upsert({
        where: { instrumentId: instrument.id },
        create: { instrumentId: instrument.id, ...draft, ok: true, message: '', fetchedAt: new Date() },
        update: { ...draft, ok: true, message: '', fetchedAt: new Date() },
      });
      return toView(row);
    } catch (e) {
      const message = ((e as Error).message || 'خواندن معرفی شرکت ناموفق بود').slice(0, 400);
      const row = await this.prisma.instrumentProfile.upsert({
        where: { instrumentId: instrument.id },
        create: {
          instrumentId: instrument.id,
          ok: false,
          message,
          sourceFa: 'معرفی ناشر در کدال، از مسیر بورس تهران',
          fetchedAt: new Date(),
        },
        update: { ok: false, message, fetchedAt: new Date() },
      });
      return toView(row);
    }
  }
}

function emptyView(): CompanyProfileView {
  return {
    applicable: false,
    activityFa: null,
    summaryFa: null,
    companyNameFa: null,
    sourceFa: null,
    fetchedAt: null,
    ok: false,
    messageFa: null,
  };
}

function toView(row: {
  activityFa: string;
  summaryFa: string;
  companyNameFa: string;
  sourceFa: string;
  fetchedAt: Date;
  ok: boolean;
  message: string;
}): CompanyProfileView {
  return {
    applicable: true,
    activityFa: row.activityFa || null,
    summaryFa: row.summaryFa || null,
    companyNameFa: row.companyNameFa || null,
    sourceFa: row.sourceFa || null,
    fetchedAt: row.fetchedAt.toISOString(),
    ok: row.ok,
    messageFa: row.ok ? null : row.message || 'معرفی این شرکت ذخیره نشده است.',
  };
}
