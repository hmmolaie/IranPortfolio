import { extractStatementExcel } from '../fundamentals/statement-extract';
import { latinDigits } from '../fundamentals/codal-statements';

function amount(raw: string): number | null {
  const latin = latinDigits(raw).replace(/[,،٬\s]/g, '');
  const negative = /^\(.*\)$/.test(latin) || latin.startsWith('-');
  const digits = latin.replace(/[^\d.]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** سال و ماه گزارش از عنوان «منتهی به ۱۴۰۵/۰۸/۳۰» */
export function monthlyPeriodFromTitle(titleFa: string): { year: number; month: number } | null {
  const text = latinDigits(titleFa);
  const match = text.match(/منتهی\s*به\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!(year > 1300) || month < 1 || month > 12) return null;
  return { year, month };
}

export function isMonthlyActivityTitle(titleFa: string): boolean {
  return titleFa.includes('فعالیت ماهانه') || titleFa.includes('فعاليت ماهانه');
}

/**
 * جمع مبلغ فروش ماه از متن اکسل کدال.
 * مبلغ گزارش ماهانه معمولاً میلیون ریال است.
 */
export function monthlySalesFromExcel(buffer: Buffer): number | null {
  const text = extractStatementExcel(buffer);
  const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  let headerSalesCol = -1;
  let total: number | null = null;
  let sum = 0;
  let parts = 0;
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim());
    if (headerSalesCol < 0) {
      const idx = cells.findIndex((c) => c.includes('مبلغ فروش') || c === 'فروش');
      if (idx >= 0) headerSalesCol = idx;
      continue;
    }
    const label = cells[0] ?? '';
    const salesCell = headerSalesCol >= 0 ? cells[headerSalesCol] ?? '' : '';
    const value = amount(salesCell);
    if (value == null || !(value > 0)) continue;
    if (/^جمع/.test(label) || label.includes('جمع کل')) {
      total = value;
      break;
    }
    sum += value;
    parts += 1;
  }
  if (total != null) return total;
  if (parts > 0) return sum;
  // اگر ستون پیدا نشد، بزرگ‌ترین عدد کنار واژهٔ فروش
  let best: number | null = null;
  for (const line of lines) {
    if (!line.includes('فروش')) continue;
    const nums = [...latinDigits(line).matchAll(/\d[\d,،]*/g)].map((m) => amount(m[0])).filter((n): n is number => n != null && n > 0);
    const max = nums.length ? Math.max(...nums) : null;
    if (max != null && (best == null || max > best)) best = max;
  }
  return best;
}
