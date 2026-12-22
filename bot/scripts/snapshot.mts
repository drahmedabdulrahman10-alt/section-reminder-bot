/**
 * Build one self-contained snapshot JSON for the offline dashboard.
 * Reads the seed tables dumped from Supabase in /tmp/seed and prints the
 * dashboard payload on stdout. Pure: no writes anywhere.
 */
import { readFileSync } from 'node:fs';
import { planRange, nextRounds } from '../src/rotation.js';
import { buildMessageV2 } from '../src/format2.js';
import { expandTasksForDate, sortTasksForDisplay } from '../src/tasks.js';
import { cairoToday, addDays, daysBetween, formatArabicDate } from '../src/time.js';

const dir = '/tmp/seed';
const read = (name: string) => JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'));

const settings = read('settings')[0];
const tasks = read('tasks');
const exams = read('exams');
const members = read('members');
const rotations = read('rotations');
const rotationMembers = read('rotation_members');
const assignments = read('rotation_assignments');
const dayOverrides = read('day_overrides');
const pending = read('pending_messages');
const log = read('send_log');
const groupParticipants = read('group_participants');

const dataset = { members, rotations, rotationMembers, assignments, dayOverrides };
const today = cairoToday();
const DAYS = 14;

const plans = planRange(today, DAYS, tasks, dataset);

function prepCountLabel(count: number): string {
  if (count === 1) return 'اللي عليه';
  if (count === 2) return 'الاتنين اللي عليهم';
  return 'اللي عليهم';
}

function heading(plan: any, targetDate: string): string {
  const count = prepCountLabel(plan.members.length);
  const when = targetDate === today ? 'النهاردة' : 'بكرة';
  if (plan.subjectKey === 'obgyn_case') return `${count} تحضير حالة نسا`;
  if (plan.subjectKey === 'obgyn_discussion') return `${count} مناقشة ${when === 'بكرة' ? 'بكرا' : when}`;
  return `${count} تحضير حالة ${plan.taskTitle} ${when}`;
}

const days = plans.map((planDay: any) => {
  const date = planDay.date;
  const dayTasks = sortTasksForDisplay(expandTasksForDate(tasks, date));
  const message = buildMessageV2({
    mode: 'evening',
    targetDate: date,
    todayDate: today,
    tasks: dayTasks,
    plans: planDay.plans,
    exams,
    settings,
  });
  const label = formatArabicDate(date);
  return {
    date,
    label,
    weekday: label.split(' ')[0],
    is_rest: dayTasks.length === 0,
    cancelled: planDay.cancelled,
    cancel_reason: planDay.cancelReason ?? null,
    tasks: dayTasks.map((task: any) => ({
      title: task.title,
      category: task.category,
      start: task.start_time,
      end: task.end_time,
      location: task.location ?? null,
      details: task.details ?? null,
      needs_case_prep: Boolean(task.needs_case_prep),
    })),
    prep: planDay.plans.map((plan: any) => ({
      rotation_key: plan.subjectKey ?? plan.rotationName,
      task_title: plan.taskTitle,
      heading: heading(plan, date),
      students: plan.members.map((member: any) => member.name),
    })),
    message: message.text,
  };
});

const byId = new Map(members.map((member: any) => [member.id, member]));

const rotationPayload = rotations
  .filter((rotation: any) => rotation.active)
  .map((rotation: any) => {
    const queue = rotationMembers
      .filter((row: any) => row.rotation_id === rotation.id && row.active)
      .sort((a: any, b: any) => a.position - b.position)
      .map((row: any) => byId.get(row.member_id))
      .filter((member: any) => Boolean(member) && member.active);
    return {
      key: rotation.subject_key ?? rotation.name,
      name: rotation.name,
      students_per_slot: rotation.students_per_slot,
      next_index: rotation.next_index,
      queue: queue.map((member: any, index: number) => ({
        position: index + 1,
        name: member.name,
        phone: member.phone ?? null,
        is_next: index === rotation.next_index % Math.max(queue.length, 1),
      })),
      upcoming: nextRounds(dataset, rotation.id, 3).map((round: any) => ({
        round: round.round,
        students: round.members.map((member: any) => member.name),
      })),
    };
  });

const examPayload = exams
  .map((exam: any) => ({
    title: exam.title,
    date: exam.exam_date,
    days_left: daysBetween(today, exam.exam_date),
    show_in_reminder: Boolean(exam.show_in_reminder),
  }))
  .sort((a: any, b: any) => a.days_left - b.days_left);

const payload = {
  meta: {
    version: 1,
    generated_at: new Date().toISOString(),
    source: 'section-reminder-bot',
    note: 'نسخة محلية للعرض فقط',
  },
  today,
  section: {
    name: settings.group_name ?? 'Section 2',
    label: settings.section_label ?? 'السكشن',
    header_text: settings.header_text ?? '',
    students_count: members.filter((member: any) => member.active).length,
  },
  settings: {
    evening_enabled: Boolean(settings.evening_enabled),
    morning_enabled: Boolean(settings.morning_enabled),
    send_hour_cairo: settings.send_hour_cairo,
    morning_send_hour: settings.morning_send_hour,
    send_catchup_hours: settings.send_catchup_hours,
    send_empty_day: Boolean(settings.send_empty_day),
    public_view_enabled: Boolean(settings.public_view_enabled),
    show_exam_countdowns: Boolean(settings.show_exam_countdowns),
  },
  exams: examPayload,
  rotations: rotationPayload,
  days,
  members: members
    .filter((member: any) => member.active)
    .sort((a: any, b: any) => (a.list_order ?? 0) - (b.list_order ?? 0))
    .map((member: any) => ({
      name: member.name,
      phone: member.phone ?? null,
      nickname: member.nickname ?? null,
    })),
  pending: pending.map((row: any) => ({
    id: row.id,
    target_date: row.target_date,
    run_type: row.run_type,
    status: row.status,
    created_at: row.created_at,
    decided_at: row.decided_at ?? null,
    sent_at: row.sent_at ?? null,
    send_error: row.send_error ?? null,
    parts_count: Array.isArray(row.parts) ? row.parts.length : 0,
    message_text: row.message_text,
  })),
  group: groupParticipants
    .map((row: any) => {
      const phone = (row.phone ?? '').replace(/[^\d]/g, '');
      const match = phone
        ? members.find((member: any) => String(member.phone ?? '').replace(/[^\d]/g, '') === phone)
        : undefined;
      return {
        name: match?.name ?? row.wa_name ?? null,
        phone: phone || null,
        is_admin: Boolean(row.is_admin || row.is_super_admin),
        matched: Boolean(match),
      };
    })
    .sort((a: any, b: any) => Number(b.is_admin) - Number(a.is_admin) || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'ar')),
  log: log.map((row: any) => ({
    run_type: row.run_type,
    target_date: row.target_date,
    status: row.status,
    error: row.error ?? null,
    created_at: row.created_at,
  })),
};

process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
