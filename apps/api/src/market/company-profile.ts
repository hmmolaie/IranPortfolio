/** معرفی ناشر از همان مسیر کدالِ بورس تهران. موضوع فعالیت متن رسمی شرکت است، نه متن مدل. */

const FETCH_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0',
  Accept: 'application/json,text/plain,*/*',
  Referer: 'https://www.tsetmc.com/',
  Origin: 'https://www.tsetmc.com',
};

export type CompanyProfileDraft = {
  activityFa: string;
  summaryFa: string;
  companyNameFa: string;
  sourceFa: string;
};

export async function fetchCompanyProfile(input: {
  symbol: string;
  insCode: string | null;
}): Promise<CompanyProfileDraft> {
  const publisher = await fetchPublisher(input.symbol);
  const identity = input.insCode ? await fetchIdentity(input.insCode).catch(() => null) : null;
  const activity = joinFa(
    [textOf(identity?.sector), textOf(identity?.subSector)].filter(Boolean),
  );
  const subject = shortText(publisher ? pick(publisher, ['activitySubject']) : '');
  const companyNameFa = (publisher ? pick(publisher, ['name']) : '') || textOf(identity?.companyName);
  if (!activity && !subject) {
    throw new Error('معرفی این نماد در کدال پیدا نشد.');
  }
  return {
    activityFa: activity,
    summaryFa: subject,
    companyNameFa,
    sourceFa: 'معرفی ناشر در کدال، از مسیر بورس تهران',
  };
}

async function fetchPublisher(symbol: string): Promise<Record<string, unknown> | null> {
  let last = 'معرفی ناشر خوانده نشد';
  for (const variant of symbolVariants(symbol)) {
    const url = `https://cdn.tsetmc.com/api/Codal/GetCodalPublisherBySymbol/${encodeURIComponent(variant)}`;
    try {
      const json = await fetchJson(url);
      const row = asRecord(json.codalPublisher ?? json.CodalPublisher ?? json);
      if (pick(row, ['activitySubject', 'name'])) return row;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(last);
}

async function fetchIdentity(insCode: string): Promise<{ sector: string; subSector: string; companyName: string } | null> {
  const json = await fetchJson(`https://cdn.tsetmc.com/api/Instrument/GetInstrumentIdentity/${encodeURIComponent(insCode)}`);
  const identity = asRecord(json.instrumentIdentity ?? json);
  const sector = asRecord(identity.sector);
  const sub = asRecord(identity.subSector);
  return {
    sector: textOf(sector.lSecVal),
    subSector: textOf(sub.lSoSecVal),
    companyName: textOf(identity.lVal30),
  };
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(25_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`بورس تهران پاسخ ${res.status} داد`);
  try {
    const json = JSON.parse(text) as unknown;
    return asRecord(json);
  } catch {
    throw new Error('پاسخ معرفی شرکت قابل خواندن نبود');
  }
}

function symbolVariants(symbol: string): string[] {
  const arabic = symbol.replace(/ی/g, 'ي').replace(/ک/g, 'ك');
  const persian = symbol.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ى/g, 'ی');
  return [...new Set([symbol.trim(), arabic, persian].filter(Boolean))];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function pick(row: Record<string, unknown>, names: string[]): string {
  const lower = new Map(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
  for (const name of names) {
    const found = textOf(row[name] ?? lower.get(name.toLowerCase()));
    if (found) return found;
  }
  return '';
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function joinFa(parts: string[]): string {
  return parts.filter((part, index) => part && parts.indexOf(part) === index).join('، ');
}

function shortText(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  const max = 480;
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('۔'), cut.lastIndexOf('؛'));
  return `${(stop > 160 ? cut.slice(0, stop + 1) : cut).trim()}…`;
}
