/** سهامداران عمدهٔ یک نماد از بورس تهران. درصد و تغییر تعداد سهم همان گزارش رسمی است. */

const HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0',
  Accept: 'application/json,text/plain,*/*',
  Referer: 'https://www.tsetmc.com/',
  Origin: 'https://www.tsetmc.com',
};

export type HolderRow = {
  externalId: string;
  nameFa: string;
  shares: number;
  percent: number;
  changeShares: number | null;
  tradeDate: Date;
};

export async function fetchMajorHolders(insCode: string, fallbackDate: Date): Promise<HolderRow[]> {
  const urls = [
    `https://cdn.tsetmc.com/api/Shareholder/GetInstrumentShareHolderLast/${encodeURIComponent(insCode)}`,
    `https://cdn.tsetmc.com/api/Shareholder/${encodeURIComponent(insCode)}/1`,
  ];
  let last = 'فهرست سهامداران خوانده نشد';
  for (const url of urls) {
    try {
      const json = await fetchJson(url);
      const rows = holderArray(json).map((row) => parseHolder(row, fallbackDate)).filter((row): row is HolderRow => row != null);
      if (rows.length) return rows;
      last = 'فهرست سهامداران عمده خالی بود';
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(last);
}

function parseHolder(row: Record<string, unknown>, fallbackDate: Date): HolderRow | null {
  const nameFa = text(row.shareHolderName ?? row.ShareHolderName ?? row.name);
  if (nameFa.length < 2) return null;
  const shares = num(row.numberOfShares ?? row.NumberOfShares ?? row.shares);
  const percent = num(row.perOfShares ?? row.PerOfShares ?? row.percent);
  if (shares == null || percent == null || !(shares >= 0) || !(percent >= 0) || percent > 100) return null;
  const id = text(row.shareHolderID ?? row.shareHolderId ?? row.ShareHolderID);
  return {
    externalId: /^\d+$/.test(id) && id !== '0' ? id : nameKey(nameFa),
    nameFa,
    shares,
    percent: Math.round(percent * 100) / 100,
    changeShares: num(row.change ?? row.changeAmount ?? row.Change),
    tradeDate: dateFromDEven(row.dEven ?? row.DEven) ?? fallbackDate,
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  const textBody = await res.text();
  if (!res.ok) throw new Error(`بورس تهران پاسخ ${res.status} داد`);
  try {
    return JSON.parse(textBody.replace(/([:\[,]\s*)(-?\d{16,})(?=\s*[,}\]])/g, '$1"$2"')) as unknown;
  } catch {
    throw new Error('پاسخ سهامداران قابل خواندن نبود');
  }
}

function holderArray(json: unknown): Record<string, unknown>[] {
  const rec = asRecord(json);
  for (const key of ['shareHolder', 'shareholder', 'shareHolders', 'instrumentShareHolder']) {
    if (Array.isArray(rec[key])) return rec[key].map(asRecord);
  }
  return [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  return '';
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function dateFromDEven(value: unknown): Date | null {
  const raw = text(value);
  if (!/^\d{8}$/.test(raw)) return null;
  const year = Number(raw.slice(0, 4));
  const month = Number(raw.slice(4, 6)) - 1;
  const day = Number(raw.slice(6, 8));
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  return new Date(Date.UTC(year, month, day));
}

function nameKey(name: string): string {
  const folded = name.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ى/g, 'ی').replace(/\s+/g, '');
  return `name:${folded.slice(0, 80)}`;
}
