import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** پیش‌فرض‌ها فقط وقتی در دیتابیس خالی باشند؛ ادمین در تنظیمات عوضشان می‌کند */
export const DEFAULT_CODAL_SEARCH_URL = 'https://search.codal.ir/api/search/v2/q';
export const DEFAULT_CODAL_SITE_URL = 'https://www.codal.ir';
export const DEFAULT_TSETMC_CODAL_BASE = 'https://cdn.tsetmc.com/api/Codal';

const CONFIG_ID = 'default';

export type CodalSource = {
  /** جستجوی اطلاعیه‌ها، مثل search.codal.ir/api/search/v2/q */
  searchApiUrl: string;
  /** ریشهٔ سایت کدال برای پیوند گزارش و دامنهٔ مجاز فایل */
  codalSiteUrl: string;
  /** ریشهٔ کدال روی tsetmc، بدون اسلش آخر؛ از بیرون ایران در دسترس است */
  tsetmcCodalBaseUrl: string;
};

export function defaultCodalSource(): CodalSource {
  return {
    searchApiUrl: DEFAULT_CODAL_SEARCH_URL,
    codalSiteUrl: DEFAULT_CODAL_SITE_URL,
    tsetmcCodalBaseUrl: DEFAULT_TSETMC_CODAL_BASE,
  };
}

export function normalizeCodalHttpUrl(raw: string, labelFa: string): string {
  const t = raw.trim();
  if (!t) throw new BadRequestException(`${labelFa} را وارد کنید`);
  if (t.length > 500) throw new BadRequestException(`${labelFa} بیش از حد طولانی است`);
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    throw new BadRequestException(`${labelFa} نامعتبر است`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BadRequestException(`${labelFa} باید با http یا https باشد`);
  }
  if (!url.hostname.includes('.')) throw new BadRequestException(`${labelFa} نامعتبر است`);
  return url.toString().replace(/\/+$/, '');
}

/** زیردامنه‌های همان ریشه هم مجازند؛ www.codal.ir یعنی excel.codal.ir هم پذیرفته می‌شود */
export function hostMatchesSite(hostname: string, siteUrl: string): boolean {
  let siteHost: string;
  try {
    siteHost = new URL(siteUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  const host = hostname.toLowerCase();
  const root = siteHost.replace(/^www\./, '');
  return host === siteHost || host === root || host.endsWith(`.${root}`);
}

export async function readCodalSource(prisma: PrismaService): Promise<CodalSource> {
  const row = await prisma.codalStatementSync.findUnique({ where: { id: CONFIG_ID } });
  const fallback = defaultCodalSource();
  return {
    searchApiUrl: row?.searchApiUrl?.trim() || fallback.searchApiUrl,
    codalSiteUrl: (row?.codalSiteUrl?.trim() || fallback.codalSiteUrl).replace(/\/+$/, ''),
    tsetmcCodalBaseUrl: (row?.tsetmcCodalBaseUrl?.trim() || fallback.tsetmcCodalBaseUrl).replace(/\/+$/, ''),
  };
}

export function parseCodalSourceInput(data: {
  searchApiUrl?: string;
  codalSiteUrl?: string;
  tsetmcCodalBaseUrl?: string;
}): Partial<CodalSource> {
  const out: Partial<CodalSource> = {};
  if (data.searchApiUrl != null) out.searchApiUrl = normalizeCodalHttpUrl(data.searchApiUrl, 'نشانی جستجوی کدال');
  if (data.codalSiteUrl != null) out.codalSiteUrl = normalizeCodalHttpUrl(data.codalSiteUrl, 'نشانی سایت کدال');
  if (data.tsetmcCodalBaseUrl != null) {
    out.tsetmcCodalBaseUrl = normalizeCodalHttpUrl(data.tsetmcCodalBaseUrl, 'نشانی کدال در tsetmc');
  }
  return out;
}
