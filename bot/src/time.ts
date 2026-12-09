/**
 * Africa/Cairo time helpers.
 *
 * Everything is derived from `Intl` with an explicit time zone, so Egypt's
 * summer time rule (last Friday of April -> last Thursday of October) is
 * handled by the runtime instead of being hard-coded here.
 */

export const CAIRO_TZ = 'Africa/Cairo';

const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

const PARTS_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAIRO_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface CairoParts {
  /** YYYY-MM-DD in Cairo */
  date: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** Wall-clock parts of an instant as seen in Cairo. */
export function cairoParts(instant: Date = new Date()): CairoParts {
  const parts = PARTS_FORMATTER.formatToParts(instant);
  const get = (type: string): number => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  return {
    date: `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`,
    year,
    month,
    day,
    hour,
    minute,
  };
}

/** Today's date in Cairo as YYYY-MM-DD. */
export function cairoToday(instant: Date = new Date()): string {
  return cairoParts(instant).date;
}

/** Current hour in Cairo, 0-23. */
export function cairoHour(instant: Date = new Date()): number {
  return cairoParts(instant).hour;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

export function parseDate(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new Error(`Invalid date "${date}", expected YYYY-MM-DD`);
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Adds days to a YYYY-MM-DD string using UTC arithmetic (no DST surprises). */
export function addDays(date: string, days: number): string {
  const { year, month, day } = parseDate(date);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * 86_400_000);
  return `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1, 2)}-${pad(
    shifted.getUTCDate(),
    2,
  )}`;
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayIndex(date: string): number {
  const { year, month, day } = parseDate(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function arabicWeekday(date: string): string {
  return WEEKDAYS_AR[weekdayIndex(date)] ?? '';
}

export function arabicMonth(date: string): string {
  const { month } = parseDate(date);
  return MONTHS_AR[month - 1] ?? '';
}

/** "الأحد 18 يوليو" */
export function formatArabicDate(date: string): string {
  const { day } = parseDate(date);
  return `${arabicWeekday(date)} ${day} ${arabicMonth(date)}`;
}

/** Whole days from `from` to `to` (negative when `to` is in the past). */
export function daysBetween(from: string, to: string): number {
  const a = parseDate(from);
  const b = parseDate(to);
  const ms = Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day);
  return Math.round(ms / 86_400_000);
}

/** "08:00:00" -> 480. Returns null for null/invalid input. */
export function timeToMinutes(time: string | null): number | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Postgres returns `08:00:00`; the UI and messages want `08:00`. */
export function normalizeTime(time: string | null): string | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return null;
  return `${pad(Number(match[1]), 2)}:${match[2]}`;
}

/**
 * True when a cron fire at `hour` (Cairo) should run the reminder scheduled
 * for `sendHour`. A small catch-up window keeps a delayed GitHub cron fire
 * from silently skipping the day.
 */
export function isWithinSendWindow(hour: number, sendHour: number, catchupHours: number): boolean {
  const window = Math.max(0, catchupHours);
  if (hour < sendHour) return false;
  return hour <= sendHour + window;
}

/**
 * True when `hour` is the send hour itself or inside the catch-up window after
 * it. Unlike `isWithinSendWindow` this wraps past midnight, so a 23:00 hour with
 * a 2 hour catch-up still runs at 00:xx and 01:xx.
 */
export function isSendHourWindow(hour: number, sendHour: number, catchupHours: number): boolean {
  const window = Math.max(0, catchupHours);
  const distance = (((hour - sendHour) % 24) + 24) % 24;
  return distance <= window;
}

/**
 * Normalizes an Egyptian mobile number to the international digits-only form
 * used by WhatsApp mentions: 01012345678 -> 201012345678.
 */
export function normalizeEgyptPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (!digits) return null;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20')) return digits;
  if (digits.startsWith('0')) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits;
}
