export {
  addDays,
  arabicMonth,
  arabicWeekday,
  cairoParts,
  cairoToday,
  daysBetween,
  formatArabicDate,
  normalizeTime,
  parseDate,
  weekdayIndex,
} from '@engine/time';

import { parseDate, weekdayIndex } from '@engine/time';

export const WEEKDAYS_SHORT = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];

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

export function monthLabel(year: number, month: number): string {
  return `${MONTHS_AR[month - 1] ?? ''} ${year}`;
}

/**
 * Six weeks of dates covering the month, padded with the neighbouring months'
 * days so the grid is always full.
 */
export function monthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const firstWeekday = first.getUTCDay();
  const start = new Date(first.getTime() - firstWeekday * 86_400_000);
  const days: string[] = [];
  for (let index = 0; index < 42; index += 1) {
    const day = new Date(start.getTime() + index * 86_400_000);
    days.push(
      `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(
        day.getUTCDate(),
      ).padStart(2, '0')}`,
    );
  }
  return days;
}

export function isSameMonth(date: string, year: number, month: number): boolean {
  const parsed = parseDate(date);
  return parsed.year === year && parsed.month === month;
}

export function weekdayOf(date: string): number {
  return weekdayIndex(date);
}

/** "8:00 ص" from "08:00" or "08:00:00". */
export function timeLabel(time: string | null): string {
  if (!time) return '';
  const [hourPart, minutePart] = time.split(':');
  const hour = Number(hourPart);
  if (Number.isNaN(hour)) return '';
  const meridiem = hour < 12 ? 'ص' : 'م';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${minutePart ?? '00'} ${meridiem}`;
}

/** "8:00 – 12:00 ص" — mirrors the label the WhatsApp message uses. */
export function timeRangeLabel(start: string | null, end: string | null): string {
  if (!start && !end) return '';
  if (start && !end) return timeLabel(start);
  if (!start && end) return timeLabel(end);
  const startLabel = timeLabel(start);
  const endLabel = timeLabel(end);
  const startMeridiem = startLabel.slice(-1);
  const startBare = startLabel.replace(/ [\u0635\u0645]$/, '');
  const endBare = endLabel.replace(/ [\u0635\u0645]$/, '');
  // noon ends a morning slot: 8:00 – 12:00 ص
  const endMeridiem = endBare === '12:00' ? '\u0635' : endLabel.slice(-1);
  if (startMeridiem === endMeridiem) return `${startBare} – ${endBare} ${endMeridiem}`;
  return `${startBare} ${startMeridiem} – ${endBare} ${endMeridiem}`;
}
