import { tehranDateKey } from '../news/tehran-date';
import { OZ_PER_TONNE } from './imf-gold';

export type EtfPoint = { dateKey: string; holderKey: string; nameFa: string; tonnes: number };

const ARCHIVES: Array<{ key: string; nameFa: string; url: string }> = [
  {
    key: 'gld',
    nameFa: 'اس‌پی‌دی‌آر گلد',
    url: 'https://www.spdrgoldshares.com/assets/dynamic/GLD/GLD_US_archive_EN.csv',
  },
  {
    key: 'gldm',
    nameFa: 'اس‌پی‌دی‌آر گلد مینی',
    url: 'https://www.spdrgoldshares.com/assets/dynamic/GLDM/GLDM_US_archive_EN.csv',
  },
];

const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/** تاریخچهٔ موجودی صندوق‌هایی که فایل روزانهٔ اونس را عمومی می‌گذارند. */
export async function fetchEtfHistory(since: string): Promise<{ points: EtfPoint[]; errors: string[] }> {
  const points: EtfPoint[] = [];
  const errors: string[] = [];
  for (const archive of ARCHIVES) {
    try {
      const rows = await fetchArchive(archive, since);
      if (!rows.length) errors.push(`${archive.nameFa}: فایل موجودی خالی بود`);
      points.push(...rows);
    } catch (e) {
      errors.push(`${archive.nameFa}: ${(e as Error).message}`);
    }
  }
  try {
    const iau = await fetchIauToday();
    if (iau) points.push(iau);
  } catch (e) {
    errors.push(`آی‌شرز گلد: ${(e as Error).message}`);
  }
  return { points, errors };
}

async function fetchArchive(archive: { key: string; nameFa: string; url: string }, since: string): Promise<EtfPoint[]> {
  const res = await fetch(archive.url, {
    headers: { 'User-Agent': 'Sabadyar/1.0 (gold etf holdings; educational)' },
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`پاسخ ${res.status}`);
  return parseHoldingsCsv(text, archive.key, archive.nameFa).filter((row) => row.dateKey >= since);
}

function parseHoldingsCsv(text: string, holderKey: string, nameFa: string): EtfPoint[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const headerIndex = lines.findIndex((line) => /ounce|tonne/i.test(line) && /date/i.test(line));
  if (headerIndex < 0) return [];
  const header = splitCsv(lines[headerIndex]).map((cell) => cell.trim().toLowerCase());
  const dateAt = header.findIndex((cell) => cell === 'date' || cell.startsWith('date'));
  const tonneAt = header.findIndex((cell) => cell.includes('tonne'));
  const ounceAt = header.findIndex((cell) => cell.includes('ounce') && cell.includes('trust'));
  const ounceFallback = header.findIndex((cell) => cell.includes('ounce'));
  const amountAt = tonneAt >= 0 ? tonneAt : ounceAt >= 0 ? ounceAt : ounceFallback;
  if (dateAt < 0 || amountAt < 0) return [];
  const out: EtfPoint[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    const cells = splitCsv(line);
    const dateKey = parseDate(cells[dateAt] ?? '');
    const raw = Number(String(cells[amountAt] ?? '').replace(/,/g, ''));
    if (!dateKey || !Number.isFinite(raw) || raw < 0) continue;
    const tonnes = tonneAt >= 0 ? raw : raw / OZ_PER_TONNE;
    if (tonnes > 20_000) continue;
    out.push({ dateKey, holderKey, nameFa, tonnes: Math.round(tonnes * 100) / 100 });
  }
  return out;
}

/** موجودی همین روز صندوق آی‌شرز از فهرست شمش‌های عمومی. تاریخچهٔ روزانه در این فایل نیست. */
async function fetchIauToday(): Promise<EtfPoint | null> {
  const url =
    'https://www.ishares.com/us/products/239561/ishares-gold-trust/1467271812596.ajax?fileType=csv&fileName=IAU_holdings&dataType=fund';
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Sabadyar/1.0 (gold etf holdings; educational)' },
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`پاسخ ${res.status}`);
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const headerIndex = lines.findIndex((line) => /ounce/i.test(line));
  if (headerIndex < 0) return null;
  const header = splitCsv(lines[headerIndex]).map((cell) => cell.trim().toLowerCase());
  const ounceAt = header.findIndex((cell) => cell.includes('ounce'));
  if (ounceAt < 0) return null;
  let ounces = 0;
  for (const line of lines.slice(headerIndex + 1)) {
    const raw = Number(String(splitCsv(line)[ounceAt] ?? '').replace(/,/g, ''));
    if (Number.isFinite(raw) && raw > 0) ounces += raw;
  }
  if (!(ounces > 0)) return null;
  const tonnes = Math.round((ounces / OZ_PER_TONNE) * 100) / 100;
  return { dateKey: tehranDateKey(), holderKey: 'iau', nameFa: 'آی‌شرز گلد', tonnes };
}

function parseDate(raw: string): string | null {
  const text = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slash) return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  const named = /^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})$/.exec(text);
  if (named) {
    const month = MONTHS[named[2].toLowerCase()];
    if (!month) return null;
    return `${named[3]}-${month}-${named[1].padStart(2, '0')}`;
  }
  return null;
}

function splitCsv(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      cells.push(current);
      current = '';
    } else current += ch;
  }
  cells.push(current);
  return cells;
}
