/**
 * Arabic WhatsApp message builder.
 *
 * The same module renders the message in the dashboard preview, so the admin
 * sees exactly the characters that will be sent.
 */

import type {
  ExamRow,
  PlannedAssignment,
  SendRunType,
  SettingsRow,
  TaskRow,
} from './types.js';
import { formatArabicDate, normalizeEgyptPhone, normalizeTime, timeToMinutes } from './time.js';
import { sortTasksForDisplay } from './tasks.js';
import { upcomingExams } from './countdown.js';

export const SEPARATOR = '━━━━━━━━━━━━━━';
export const MAX_MESSAGE_LENGTH = 3000;

const CLOCK_EMOJI = ['🕛', '🕐', '🕑', '🕒', '🕓', '🕔', '🕕', '🕖', '🕗', '🕘', '🕙', '🕚'];

const CLINICAL_CATEGORIES = ['clinical_round', 'practical'];
const EXTRA_CATEGORIES = ['assignment', 'bring_item', 'other', 'exam'];

export const MEDICINE_ALERT_HEADER =
  '🏥 *تذكير نزول المستشفى بكرة الثلاثاء لتحضير شيت الباطنة (لمناقشة الأربعاء):*';

export interface FormatResult {
  text: string;
  /** JIDs for Baileys' `mentions`, in the same order as the `@phone` tokens. */
  mentions: string[];
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 24h "08:00" -> "8:00 ص".
 *
 * Noon is "12:00 م" and midnight is "12:00 ص", whatever the role: a block that
 * ends at 12:00 has to read as ending at noon, not at midnight.
 */
export function formatTime12(time: string, role: 'start' | 'end' = 'start'): string {
  const minutes = timeToMinutes(time) ?? 0;
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const meridiem = hour24 < 12 ? 'ص' : 'م';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${pad2(minute)} ${meridiem}`;
}

/** "8:00 ص – 12:00 م" (one label when both ends share it). */
export function formatTimeRange(start: string | null, end: string | null): string {
  const from = normalizeTime(start);
  const to = normalizeTime(end);
  if (!from && !to) return '';
  if (from && !to) return formatTime12(from);
  if (!from && to) return formatTime12(to);
  if (from && to) {
    const startMeridiem = formatTime12(from, 'start').slice(-1);
    const endMeridiem = formatTime12(to, 'end').slice(-1);
    const startLabel = formatTime12(from, 'start').replace(/ [صم]$/, '');
    const endLabel = formatTime12(to, 'end').replace(/ [صم]$/, '');
    if (startMeridiem === endMeridiem) {
      return `${startLabel} – ${endLabel} ${endMeridiem}`;
    }
    return `${startLabel} ${startMeridiem} – ${endLabel} ${endMeridiem}`;
  }
  return '';
}

export function clockEmoji(time: string | null): string {
  const normalized = normalizeTime(time);
  if (!normalized) return '•';
  const minutes = timeToMinutes(normalized) ?? 0;
  const hour24 = Math.floor(minutes / 60) % 24;
  const hour12 = hour24 % 12;
  return CLOCK_EMOJI[hour12] ?? '•';
}

/** Label used in the case-prep block header: 1 / 2 / 3+ students. */
export function prepCountLabel(count: number): string {
  if (count === 1) return 'اللي عليه';
  if (count === 2) return 'الاتنين اللي عليهم';
  return 'اللي عليهم';
}

/** Short notice for a cancelled day (day_overrides.send_cancellation_notice). */
export function buildCancellationMessage(input: {
  targetDate: string;
  settings: SettingsRow;
  reason: string | null;
}): FormatResult {
  const when = 'بكرة';
  const lines: string[] = [];
  if (input.settings.header_text.trim()) lines.push(input.settings.header_text.trim());
  lines.push(`📅 *${formatArabicDate(input.targetDate)}*`);
  lines.push(SEPARATOR);
  lines.push(`🚫 *مفيش ${when === 'بكرة' ? 'دراسة بكرة' : 'دراسة'}* — اليوم إجازة.`);
  if (input.reason) lines.push(`السبب: _${input.reason}_`);
  lines.push('', 'استريحوا 🌴');
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), mentions: [] };
}

/**
 * WhatsApp rejects very long single messages. Splits on line boundaries at the
 * separator when possible, and never mid-line.
 */
export function splitMessage(text: string, limit = MAX_MESSAGE_LENGTH): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let current: string[] = [];
  let length = 0;

  const flush = (): void => {
    if (current.length > 0) {
      parts.push(current.join('\n').trim());
      current = [];
      length = 0;
    }
  };

  for (const line of text.split('\n')) {
    const addition = current.length === 0 ? line.length : line.length + 1;
    if (length + addition > limit && current.length > 0) {
      flush();
    }
    current.push(line);
    length += addition;
  }
  flush();
  return parts.filter((part) => part.length > 0);
}
