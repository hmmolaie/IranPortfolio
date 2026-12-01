/** یک تن طلا = این تعداد اونس تروی */
export const OZ_PER_TONNE = 32150.746568627;

const IMF_ROOT = 'https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.STA/IL/~';

export type ImfPoint = { country: string; period: string; value: number };

/** میلیون اونس یا خود اونس را به تن برمی‌گرداند. عدد ناممکن حذف می‌شود. */
export function ouncesToTonnes(raw: number): number | null {
  if (!Number.isFinite(raw) || raw < 0) return null;
  const ounces = raw >= 100_000 ? raw : raw * 1_000_000;
  const tonnes = ounces / OZ_PER_TONNE;
  if (tonnes > 45_000) return null;
  return Math.round(tonnes * 100) / 100;
}

/** میلیون دلار یا خود دلار. */
export function reservesToUsd(raw: number): number | null {
  if (!Number.isFinite(raw) || raw < 0) return null;
  return raw >= 1e10 ? raw : raw * 1_000_000;
}

export function goldSharePct(tonnes: number, reservesExGoldUsd: number | null, priceUsdPerOz: number | null): number | null {
  if (priceUsdPerOz == null || !(priceUsdPerOz > 0) || reservesExGoldUsd == null || !(reservesExGoldUsd >= 0)) return null;
  const goldUsd = tonnes * OZ_PER_TONNE * priceUsdPerOz;
  const total = goldUsd + reservesExGoldUsd;
  if (!(total > 0)) return null;
  return Math.round((goldUsd / total) * 1000) / 10;
}

export function goldValueUsd(tonnes: number, priceUsdPerOz: number | null): number | null {
  if (priceUsdPerOz == null || !(priceUsdPerOz > 0)) return null;
  return tonnes * OZ_PER_TONNE * priceUsdPerOz;
}

/**
 * حجم طلا (میلیون اونس) یا ذخایر بدون طلا (دلار) از رابط SDMX صندوق.
 * since مثل 2012-M01 است.
 */
export async function fetchImfSeries(series: string, since: string, countryCodes: string[]): Promise<ImfPoint[]> {
  const keys = [`*.${series}.M`, `.${series}.M`];
  let lastError = 'صندوق بین‌المللی پول پاسخی نداد';
  for (const key of keys) {
    try {
      const rows = await requestSeries(seriesUrl(key, since));
      const kept = rows.filter((row) => row.period >= monthKey(since));
      if (kept.length) return kept;
      lastError = 'سری ذخایر صندوق خالی بود';
    } catch (e) {
      lastError = (e as Error).message;
    }
  }
  const chunks: string[][] = [];
  for (let i = 0; i < countryCodes.length; i += 25) chunks.push(countryCodes.slice(i, i + 25));
  const merged: ImfPoint[] = [];
  for (const chunk of chunks) {
    const key = `${chunk.join('+')}.${series}.M`;
    try {
      const rows = await requestSeries(seriesUrl(key, since));
      merged.push(...rows.filter((row) => row.period >= monthKey(since)));
    } catch (e) {
      lastError = (e as Error).message;
    }
  }
  if (merged.length) return merged;
  throw new Error(lastError);
}

/** کروشه در نشانی را سرور صندوق با خطای ۴۰۰ رد می‌کند؛ بازه با startPeriod می‌رود. */
function seriesUrl(key: string, since: string): string {
  const pathKey = key.replace(/\+/g, '%2B');
  return `${IMF_ROOT}/${pathKey}?startPeriod=${since}`;
}

function briefImfBody(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (/^<!doctype html/i.test(flat) || /<html[\s>]/i.test(flat)) {
    return /<title>([^<]+)<\/title>/i.exec(flat)?.[1]?.trim() || 'صفحهٔ خطای HTML';
  }
  return flat.slice(0, 180);
}

async function requestSeries(url: string): Promise<ImfPoint[]> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/vnd.sdmx.data+csv;version=2.0.0, text/csv, application/xml, */*',
      'User-Agent': 'Sabadyar/1.0 (official gold reserves; educational)',
    },
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`صندوق بین‌المللی پول پاسخ ${res.status} داد: ${briefImfBody(text)}`);
  }
  const csv = parseSdmxCsv(text);
  if (csv.length) return csv;
  const xml = parseSdmxXml(text);
  if (xml.length) return xml;
  throw new Error(`قالب پاسخ صندوق خوانده نشد: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
}

function monthKey(since: string): string {
  const match = /^(\d{4})-M?(\d{2})/.exec(since);
  return match ? `${match[1]}-${match[2]}` : since;
}

function periodKey(raw: string): string | null {
  const match = /^(\d{4})-M?(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `${match[1]}-${match[2]}`;
}

function parseSdmxCsv(text: string): ImfPoint[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const headerIndex = lines.findIndex((line) => /TIME_PERIOD/i.test(line) && /OBS_VALUE/i.test(line));
  if (headerIndex < 0) return [];
  const delimiter = (lines[headerIndex].match(/;/g) ?? []).length > (lines[headerIndex].match(/,/g) ?? []).length ? ';' : ',';
  const header = splitCsv(lines[headerIndex], delimiter).map((cell) => cell.trim().toUpperCase());
  const timeAt = header.indexOf('TIME_PERIOD');
  const valueAt = header.indexOf('OBS_VALUE');
  const countryAt = ['COUNTRY', 'REF_AREA', 'REF_AREA_ID'].map((name) => header.indexOf(name)).find((index) => index >= 0) ?? -1;
  if (timeAt < 0 || valueAt < 0 || countryAt < 0) return [];
  const out: ImfPoint[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    const cells = splitCsv(line, delimiter);
    const country = cells[countryAt]?.trim().toUpperCase() ?? '';
    const period = periodKey(cells[timeAt] ?? '');
    const value = Number(cells[valueAt]);
    if (!/^[A-Z]{3}$/.test(country) || !period || !Number.isFinite(value)) continue;
    out.push({ country, period, value });
  }
  return out;
}

function splitCsv(line: string, delimiter: string): string[] {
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
    } else if (ch === delimiter && !quoted) {
      cells.push(current);
      current = '';
    } else current += ch;
  }
  cells.push(current);
  return cells;
}

function parseSdmxXml(xml: string): ImfPoint[] {
  const out: ImfPoint[] = [];
  const seriesRe = /<(?:\w+:)?Series\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Series>/g;
  let series: RegExpExecArray | null;
  while ((series = seriesRe.exec(xml))) {
    const country = attr(series[1], 'COUNTRY') || attr(series[1], 'REF_AREA');
    if (!/^[A-Z]{3}$/.test(country)) continue;
    const obsRe = /<(?:\w+:)?Obs\b([^>]*)\/?>/g;
    let obs: RegExpExecArray | null;
    while ((obs = obsRe.exec(series[2]))) {
      const period = periodKey(attr(obs[1], 'TIME_PERIOD'));
      const value = Number(attr(obs[1], 'OBS_VALUE'));
      if (!period || !Number.isFinite(value)) continue;
      out.push({ country, period, value });
    }
  }
  return out;
}

function attr(source: string, name: string): string {
  const match = new RegExp(`${name}="([^"]*)"`, 'i').exec(source);
  return match?.[1]?.trim().toUpperCase() ?? '';
}
