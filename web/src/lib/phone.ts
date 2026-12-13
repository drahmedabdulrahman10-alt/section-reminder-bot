/**
 * Phone handling for student numbers.
 *
 * Every number that reaches the database must be the international digits-only
 * form (2010...), because that exact string becomes the WhatsApp mention id.
 * A local 01... number silently produces a mention that pings nobody.
 */

/** Arabic-Indic and Persian digits typed on an Arabic keyboard. */
export function toLatinDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

export type PhoneResult = { ok: true; value: string } | { ok: false; reason: string };

export function normalizeEgyptMobile(raw: string | null | undefined): PhoneResult {
  const input = toLatinDigits((raw ?? '').trim());
  if (!input) return { ok: false, reason: 'مفيش رقم' };
  let digits = input.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('20')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^1[0125]\d{8}$/.test(digits)) {
    return { ok: false, reason: 'مش رقم موبايل مصري (لازم يبدأ بـ 010 أو 011 أو 012 أو 015)' };
  }
  return { ok: true, value: `20${digits}` };
}

/** Loose form for display comparisons: digits only, 20-prefixed when possible. */
export function phoneDigits(raw: string | null | undefined): string {
  const result = normalizeEgyptMobile(raw);
  return result.ok ? result.value : (raw ?? '').replace(/\D/g, '');
}

/** Arabic-tolerant name key: same student typed slightly differently still matches. */
export function nameKey(raw: string): string {
  return raw
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}
