import { foldFa } from './tehran-chat';

/** نماد بورسی با ی و ک فارسی؛ فاصلهٔ داخل نماد مثل «آ س پ» می‌ماند. */
export function canonicalSymbol(symbol: string): string {
  return foldFa(symbol).replace(/ى/g, 'ی');
}

/**
 * پسوند یک‌رقمی تابلو مثل فملی2. رقمِ چسبیده به رقم دیگر مال خود نماد است، مثل اخزا202.
 */
export function boardSuffixBase(symbol: string): string | null {
  const folded = canonicalSymbol(symbol.replace(/#.*$/, ''));
  const match = folded.match(/^(.*[^0-9۰-۹٠-٩])([1-9۱-۹])$/);
  const base = match?.[1]?.trim() ?? '';
  return base.length >= 1 ? base : null;
}
