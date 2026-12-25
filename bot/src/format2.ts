/**
 * Second-generation message layout.
 *
 * Built to the formatting spec he gave: no long dash separators, sections split
 * by a blank line, WhatsApp bold for headings, times in backticks, a leading
 * ">" blockquote for item lines, and the week number only in the title.
 *
 * This is the live layout: send.ts composes with buildMessageV2().
 */

import type { ExamRow, PlannedAssignment, SendRunType, SettingsRow, TaskRow } from './types.js';
import { formatArabicDate, normalizeTime, timeToMinutes } from './time.js';
import { sortTasksForDisplay } from './tasks.js';
import { upcomingExams, type ExamCountdown } from './countdown.js';
import { MEDICINE_ALERT_HEADER } from './format.js';
import { normalizeEgyptPhone } from './time.js';

export interface FormatV2Input {
  mode: SendRunType;
  targetDate: string;
  todayDate: string;
  tasks: TaskRow[];
  plans: PlannedAssignment[];
  exams: ExamRow[];
  settings: SettingsRow;
  alerts?: PlannedAssignment[];
  /** Rows to print today, already snapped to this message's day by the planner. */
  countdowns?: ExamCountdown[];
}

export interface FormatV2Result {
  text: string;
  mentions: string[];
}

const CLINICAL_CATEGORIES = ['clinical_round', 'practical'];
const EXTRA_CATEGORIES = ['assignment', 'bring_item', 'other', 'exam'];

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function whenWord(mode: SendRunType, targetDate: string, todayDate: string): string {
  if (mode === 'morning') return 'النهاردة';
  return targetDate === todayDate ? 'النهاردة' : 'بكرة';
}

/** 24h "08:00" -> "8:00 ص"; noon is م, midnight is ص. */
export function clock(time: string | null): string {
  const minutes = timeToMinutes(normalizeTime(time)) ?? 0;
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const meridiem = hour24 < 12 ? 'ص' : 'م';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${pad2(minute)} ${meridiem}`;
}

/** "8:00 – 9:20 ص" / "10:00 ص – 12:00 م", wrapped in backticks by the caller. */
export function clockRange(start: string | null, end: string | null): string {
  const from = normalizeTime(start);
  const to = normalizeTime(end);
  if (!from && !to) return '';
  if (from && !to) return clock(from);
  if (!from && to) return clock(to);
  const a = clock(from);
  const b = clock(to);
  if (a.slice(-1) === b.slice(-1)) {
    return `${a.replace(/ [صم]$/, '')} – ${b}`;
  }
  return `${a} – ${b}`;
}

interface GroupPlace {
  key: string;
  room: string | null;
  tutor: string | null;
}

interface PeriodMeta {
  week: number | null;
  groups: GroupPlace[];
  tutor: string | null;
  place: string | null;
}

/**
 * Reads the places and tutors out of what the schedule stores today:
 * location "حجرة 901 (أ) — حجرة 903 (ب)" and details "أ: د/ … | ب: د/ … | الأسبوع 4".
 */
export function parsePeriodMeta(task: TaskRow): PeriodMeta {
  const location = (task.location ?? '').trim();
  const details = (task.details ?? '').trim();

  const weekMatch = `${location} ${details}`.match(/الأسبوع\s*(\d+)/);
  const week = weekMatch ? Number(weekMatch[1]) : null;

  const groups: GroupPlace[] = [];
  const roomMatches = [...location.matchAll(/(حجرة|قاعة)\s*([^\s(—|]+)\s*\(([^)]+)\)/g)];
  for (const match of roomMatches) {
    groups.push({ key: match[3].trim(), room: `${match[1]} ${match[2].trim()}`, tutor: null });
  }
  const tutorMatches = [...details.matchAll(/(^|\|)\s*([^:|]+?)\s*:\s*((?:د|ط|أ\.د)\/[^|]+)/g)];
  for (const match of tutorMatches) {
    const key = match[2].trim();
    const tutor = match[3].trim();
    const existing = groups.find((group) => group.key === key);
    if (existing) existing.tutor = tutor;
    else groups.push({ key, room: null, tutor });
  }

  const plainTutor = details
    .split('|')
    .map((part) => part.trim())
    .find((part) => /^(د|ط|أ\.د)\//.test(part)) ?? null;

  const place = location && groups.length === 0 ? location : null;
  return { week, groups, tutor: plainTutor, place };
}

function stripWeek(text: string): string {
  return text.replace(/\s*\|\s*الأسبوع\s*\d+/, '').replace(/الأسبوع\s*\d+/g, '').trim();
}

function taskLabel(task: TaskRow): string {
  // "الباطنة — الفترة الثانية (GD)" -> "GD"; "الباطنة — الفترة الأولى: مرور…" -> "مرور…"
  const afterDash = task.title.split('—').slice(1).join('—').trim();
  const source = afterDash || task.title;
  const paren = source.match(/\(([^)]+)\)/);
  if (paren && paren[1].trim()) return paren[1].trim();
  const afterColon = source.split(':').slice(1).join(':').trim();
  return afterColon || source.replace(/\(.*?\)/g, '').trim() || source;
}

function subjectOf(task: TaskRow): string {
  return task.title.split('—')[0].trim() || task.title;
}

function memberLine(
  member: { name: string; phone: string | null },
  index: number,
  mentions: string[],
): string {
  const position = `${index + 1}-`;
  if (!member.phone) return `${position} ${member.name}`;
  const digits = normalizeEgyptPhone(member.phone) ?? member.phone.replace(/[^\d]/g, '');
  mentions.push(`${digits}@s.whatsapp.net`);
  return `${position} @${digits} (${member.name})`;
}

function groupPlaceLines(meta: PeriodMeta): string[] {
  return meta.groups
    .filter((group) => group.room || group.tutor)
    .map((group) => {
      const bits: string[] = [];
      if (group.room) bits.push(group.room);
      if (group.tutor) bits.push(group.tutor);
      return `*مجموعة (${group.key}):* ${bits.join(' — ')}`;
    });
}

/** Words that mark a period as roaming: it has no fixed room by design. */
const ROAMING_HINTS = /مرور|عيادات|جولات|جولة|بالقسم|rounds/i;

const PLACE_PENDING = 'المكان لسه مش محدد';

/**
 * Whether a session needs a fixed room at all. A roaming period (مرور / عيادات /
 * rounds) or a clinical round never gets a place line, not even the placeholder:
 * saying "location not set" about rounds across the department is misleading.
 */
function needsFixedRoom(task: TaskRow): boolean {
  if (ROAMING_HINTS.test(`${task.title} ${task.details ?? ''}`)) return false;
  if (task.category === 'clinical_round') return false;
  return true;
}

/** The place line for a period, or null when no line should be printed. */
function placeLine(task: TaskRow, place: string | null): string | null {
  if (place) return `📍 ${place}`;
  return needsFixedRoom(task) ? `📍 ${PLACE_PENDING}` : null;
}

/** Two periods share a distribution when every group matches on room and tutor. */
function sameDistribution(a: PeriodMeta, b: PeriodMeta): boolean {
  if (a.groups.length === 0 || b.groups.length === 0) return false;
  if (a.groups.length !== b.groups.length) return false;
  return a.groups.every((group) => {
    const other = b.groups.find((candidate) => candidate.key === group.key);
    return Boolean(other) && other!.room === group.room && other!.tutor === group.tutor;
  });
}

export function buildMessageV2(input: FormatV2Input): FormatV2Result {
  const tasks = sortTasksForDisplay(input.tasks).map((task) => ({
    ...task,
    start_time: normalizeTime(task.start_time),
    end_time: normalizeTime(task.end_time),
  }));

  const clinical = tasks.filter((task) => CLINICAL_CATEGORIES.includes(task.category));
  const lectures = tasks.filter((task) => task.category === 'lecture');
  const extras = tasks.filter((task) => EXTRA_CATEGORIES.includes(task.category));
  const metas = new Map(tasks.map((task) => [task.id, parsePeriodMeta(task)]));

  const week = [...metas.values()].map((meta) => meta.week).find((value) => value !== null) ?? null;
  const mentions: string[] = [];
  const blocks: string[] = [];

  const when = whenWord(input.mode, input.targetDate, input.todayDate);
  const morning = input.mode === 'morning';
  const greeting = morning ? '' : input.settings.header_text.trim();
  if (greeting) blocks.push(greeting);

  const title = morning
    ? `*☀️ صباح الخير — جدول النهاردة — ${formatArabicDate(input.targetDate)}${week ? ` (الأسبوع ${week})` : ''}*`
    : `*📅 جدول بكرة — ${formatArabicDate(input.targetDate)}${week ? ` (الأسبوع ${week})` : ''}*`;
  blocks.push(title);

  if (clinical.length > 0) {
    const subjects = new Set(clinical.map(subjectOf));
    const heading =
      subjects.size === 1 && clinical.length > 1
        ? `*🩺 عملي ${[...subjects][0]}*`
        : '*🩺 العملي*';
    const lines: string[] = [heading];

    for (let index = 0; index < clinical.length; index += 1) {
      const task = clinical[index];
      const meta = metas.get(task.id)!;
      const time = clockRange(task.start_time, task.end_time);
      lines.push(`> ${time ? `\`${time}\` | ` : ''}${taskLabel(task)}`);

      const next = clinical[index + 1];
      const nextMeta = next ? metas.get(next.id)! : null;
      if (nextMeta && sameDistribution(meta, nextMeta)) {
        // Both periods share the same distribution: it is printed once, after
        // the second period, further down.
        continue;
      }
      const previous = clinical[index - 1];
      const previousMeta = previous ? metas.get(previous.id)! : null;
      if (previousMeta && sameDistribution(meta, previousMeta)) {
        lines.push(...groupPlaceLines(meta));
        continue;
      }
      const groupLines = groupPlaceLines(meta);
      if (groupLines.length > 0) {
        lines.push(...groupLines);
      } else if (!(nextMeta && nextMeta.place === meta.place && meta.place)) {
        // A place shared by consecutive periods is printed once, under the last.
        const line = placeLine(task, meta.place);
        if (line) lines.push(line);
      }
      if (meta.tutor && groupLines.length === 0) lines.push(meta.tutor);
    }
    blocks.push(lines.join('\n'));
  }

  if (lectures.length > 0) {
    const lines: string[] = ['*🎓 المحاضرات*'];
    for (const task of lectures) {
      const meta = metas.get(task.id)!;
      const time = clockRange(task.start_time, task.end_time);
      lines.push(`> ${time ? `\`${time}\` | ` : ''}${taskLabel(task)}`);
      const lecturePlace = placeLine(task, meta.place);
      if (lecturePlace) lines.push(`> ${lecturePlace}`);
    }
    blocks.push(lines.join('\n'));
  }

  if (extras.length > 0) {
    const lines: string[] = ['*📌 مهام وتنبيهات*'];
    for (const task of extras) {
      const time = clockRange(task.start_time, task.end_time);
      lines.push(`> ${time ? `\`${time}\` | ` : ''}${task.title}`);
    }
    blocks.push(lines.join('\n'));
  }

  if (tasks.length === 0) {
    blocks.push(`مفيش جدول ${when} — يوم راحة 🌴`);
  }

  const plans = input.plans.filter((plan) => plan.members.length > 0);
  if (plans.length > 0) {
    const byTask = new Map<string, PlannedAssignment[]>();
    for (const plan of plans) {
      const bucket = byTask.get(plan.taskId);
      if (bucket) bucket.push(plan);
      else byTask.set(plan.taskId, [plan]);
    }
    const lines: string[] = [];
    for (const taskPlans of byTask.values()) {
      const subject = taskPlans[0].taskTitle.split('—')[0].trim();
      const total = taskPlans.reduce((count, plan) => count + plan.members.length, 0);
      const count = total === 1 ? 'اللي عليه' : total === 2 ? 'الاتنين اللي عليهم' : 'اللي عليهم';
      // OB/GYN runs one session per day, so its heading names that session
      // instead of the combined "نسا وتوليد — حالة/مناقشة" title.
      const subjectKey = taskPlans[0].subjectKey;
      const heading =
        subjectKey === 'obgyn_case'
          ? `${count} تحضير حالة نسا ${when}`
          : subjectKey === 'obgyn_discussion'
            ? `${count} مناقشة ${when}`
            : `${count} تحضير حالة ${subject} ${when}`;
      lines.push(`*📋 ${heading}*`);
      for (const plan of taskPlans) {
        if (taskPlans.length > 1) lines.push(`*${plan.groupLabel ?? plan.rotationName}:*`);
        plan.members.forEach((member, index) => lines.push(memberLine(member, index, mentions)));
      }
    }
    blocks.push(lines.join('\n'));
  }

  const alerts = (input.alerts ?? []).filter((alert) => alert.members.length > 0);
  if (alerts.length > 0) {
    const lines: string[] = [MEDICINE_ALERT_HEADER];
    for (const alert of alerts) {
      lines.push(`*${alert.groupLabel ?? alert.rotationName}:*`);
      alert.members.forEach((member, index) => lines.push(memberLine(member, index, mentions)));
    }
    blocks.push(lines.join('\n'));
  }

  const countdowns = input.settings.show_exam_countdowns
    ? (input.countdowns ?? upcomingExams(input.exams, input.todayDate))
    : [];
  if (countdowns.length > 0) {
    const lines = ['*⏳ العد التنازلي للامتحانات*'];
    for (const item of countdowns) lines.push(`> باقي على ${item.exam.title}: *${item.label}*`);
    blocks.push(lines.join('\n'));
  }

  const text = blocks
    .map((block) => block.replace(/\n{3,}/g, '\n\n').trim())
    .filter((block) => block.length > 0)
    .join('\n\n');

  return { text, mentions: Array.from(new Set(mentions)) };
}

export { stripWeek };
