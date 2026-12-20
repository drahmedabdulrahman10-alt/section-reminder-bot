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

export interface FormatInput {
  mode: SendRunType;
  /** Cairo date the message is about (YYYY-MM-DD). */
  targetDate: string;
  /** Cairo date the message is written on, used for countdowns. */
  todayDate: string;
  tasks: TaskRow[];
  plans: PlannedAssignment[];
  exams: ExamRow[];
  settings: SettingsRow;
  /** Preview rows for tomorrow's medicine round: names only, nothing committed. */
  alerts?: PlannedAssignment[];
}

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

function whenWord(mode: SendRunType, targetDate: string, todayDate: string): string {
  if (mode === 'morning') return 'النهاردة';
  return targetDate === todayDate ? 'النهاردة' : 'بكرة';
}

function taskBlockLines(task: TaskRow): string[] {
  const lines: string[] = [];
  const range = formatTimeRange(task.start_time, task.end_time);
  const clock = clockEmoji(task.start_time);
  if (range) {
    lines.push(`${clock} ${range}: *${task.title}*`);
  } else {
    lines.push(`• *${task.title}*`);
  }
  if (task.location) lines.push(`📍 ${task.location}`);
  if (task.details) lines.push(`_${task.details}_`);
  return lines;
}

function extraTaskLines(task: TaskRow): string[] {
  const range = formatTimeRange(task.start_time, task.end_time);
  const head = range ? `• *${task.title}* — ${range}` : `• *${task.title}*`;
  const lines = [head];
  if (task.location) lines.push(`  📍 ${task.location}`);
  if (task.details) lines.push(`  _${task.details}_`);
  return lines;
}

function prepBlockLines(
  plan: PlannedAssignment,
  mode: SendRunType,
  targetDate: string,
  todayDate: string,
  mentions: string[],
): string[] {
  const when = whenWord(mode, targetDate, todayDate);
  const count = prepCountLabel(plan.members.length);
  // OB/GYN runs one session per day, so the heading names that session alone
  // instead of the combined "نسا وتوليد — حالة/مناقشة" title.
  const heading =
    plan.subjectKey === 'obgyn_case'
      ? `${count} تحضير حالة نسا`
      : plan.subjectKey === 'obgyn_discussion'
        ? `${count} مناقشة ${when === 'بكرة' ? 'بكرا' : when}`
        : `${count} تحضير حالة ${plan.taskTitle} ${when}`;
  const lines = [`📋 *${heading}:*`];
  plan.members.forEach((member, index) => {
    lines.push(memberLine(member, index, mentions));
  });
  return lines;
}

function memberLine(member: { name: string; phone: string | null }, index: number, mentions: string[]): string {
  const position = `${index + 1}-`;
  if (!member.phone) return `${position} ${member.name}`;
  const digits = normalizeEgyptPhone(member.phone) ?? member.phone.replace(/[^\d]/g, '');
  mentions.push(`${digits}@s.whatsapp.net`);
  return `${position} @${digits} (${member.name})`;
}

/** One task served by several parallel queues, e.g. مجموعة (A) أ and ب. */
function groupedPrepLines(
  plans: PlannedAssignment[],
  when: string,
  mentions: string[],
): string[] {
  const total = plans.reduce((count, plan) => count + plan.members.length, 0);
  // A task split into periods keeps its subject in the heading: "الباطنة —
  // الفترة الثالثة…" still reads as "تحضير حالة الباطنة".
  const subject = plans[0].taskTitle.split('—')[0].trim() || plans[0].taskTitle;
  const lines = [`📋 *${prepCountLabel(total)} تحضير حالة ${subject} ${when}:*`];
  for (const plan of plans) {
    lines.push(`*${plan.groupLabel ?? plan.rotationName}:*`);
    plan.members.forEach((member, index) => {
      lines.push(memberLine(member, index, mentions));
    });
  }
  return lines;
}

function alertLines(alerts: PlannedAssignment[], mentions: string[]): string[] {
  const lines = [MEDICINE_ALERT_HEADER];
  for (const alert of alerts) {
    lines.push(`*${alert.groupLabel ?? alert.rotationName}:*`);
    alert.members.forEach((member, index) => {
      lines.push(memberLine(member, index, mentions));
    });
  }
  return lines;
}

export function buildMessage(input: FormatInput): FormatResult {
  const { mode, targetDate, todayDate, settings, plans } = input;
  const tasks = sortTasksForDisplay(input.tasks).map((task) => ({
    ...task,
    start_time: normalizeTime(task.start_time),
    end_time: normalizeTime(task.end_time),
  }));

  const clinical = tasks.filter((task) => CLINICAL_CATEGORIES.includes(task.category));
  const lectures = tasks.filter((task) => task.category === 'lecture');
  const extras = tasks.filter((task) => EXTRA_CATEGORIES.includes(task.category));
  const mentions: string[] = [];
  const lines: string[] = [];

  if (mode === 'morning') {
    lines.push(`☀️ صباح الخير — جدول النهاردة — ${formatArabicDate(targetDate)}`);
  } else {
    if (settings.header_text.trim()) lines.push(settings.header_text.trim());
    lines.push(`📅 *جدول بكرة — ${formatArabicDate(targetDate)}*`);
  }
  lines.push(SEPARATOR);

  if (clinical.length > 0) {
    lines.push('🩺 *العملي:*');
    for (const task of clinical) lines.push(...taskBlockLines(task));
  }

  if (lectures.length > 0) {
    if (clinical.length > 0) lines.push('');
    lines.push('🎓 *المحاضرات:*');
    for (const task of lectures) lines.push(...taskBlockLines(task));
  }

  if (extras.length > 0) {
    if (clinical.length > 0 || lectures.length > 0) lines.push('');
    lines.push('📌 *مهام وتنبيهات إضافية:*');
    for (const task of extras) lines.push(...extraTaskLines(task));
  }

  if (tasks.length === 0) {
    lines.push(`مفيش جدول ${whenWord(mode, targetDate, todayDate)} — يوم راحة 🌴`);
  }

  const orderedPlans = plans.filter((plan) => plan.members.length > 0);
  if (orderedPlans.length > 0) {
    const when = whenWord(mode, targetDate, todayDate);
    const byTask = new Map<string, PlannedAssignment[]>();
    for (const plan of orderedPlans) {
      const bucket = byTask.get(plan.taskId);
      if (bucket) bucket.push(plan);
      else byTask.set(plan.taskId, [plan]);
    }
    lines.push('');
    for (const taskPlans of byTask.values()) {
      if (taskPlans.length === 1) {
        lines.push(...prepBlockLines(taskPlans[0], mode, targetDate, todayDate, mentions));
      } else {
        lines.push(...groupedPrepLines(taskPlans, when, mentions));
      }
    }
  }

  const alerts = (input.alerts ?? []).filter((alert) => alert.members.length > 0);
  if (alerts.length > 0) {
    lines.push('');
    lines.push(...alertLines(alerts, mentions));
  }

  // The closing separator belongs to the countdown block: with the countdown
  // quiet there is nothing to close, so the message ends after the prep lines.
  const countdowns = settings.show_exam_countdowns ? upcomingExams(input.exams, todayDate) : [];
  if (countdowns.length > 0) {
    lines.push('', SEPARATOR, '⏳ *العد التنازلي للامتحانات:*');
    for (const item of countdowns) {
      lines.push(`• باقي على ${item.exam.title}: *${item.label}*`);
    }
    lines.push('');
  }

  const text = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+$/, '')
    .trim();

  return { text, mentions: dedupe(mentions) };
}

function dedupe(values: string[]): string[] {
  return Array.from(new Set(values));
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
