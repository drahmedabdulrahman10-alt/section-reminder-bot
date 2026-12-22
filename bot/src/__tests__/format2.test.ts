import { describe, expect, it } from 'vitest';
import { buildMessageV2 } from '../format2.js';
import type { MemberRow, PlannedAssignment, TaskRow } from '../types.js';
import { DEFAULT_SETTINGS } from '../types.js';

function task(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 't1',
    task_date: '2026-12-23',
    title: 'الباطنة',
    subject_key: 'medicine',
    category: 'clinical_round',
    start_time: '08:00',
    end_time: '10:00',
    location: null,
    details: 'الأسبوع 4',
    needs_case_prep: false,
    rotation_id: null,
    recurring_weekday: null,
    recurring_until: null,
    ...overrides,
  };
}

function plan(overrides: Partial<PlannedAssignment> = {}): PlannedAssignment {
  const members: MemberRow[] = [
    { id: 'm1', name: 'محمد احمد', phone: '01000000001', nickname: null, list_order: 1, active: true },
  ];
  return {
    taskId: 't1',
    taskTitle: 'الباطنة — الفترة الثالثة: السكنى العملي',
    subjectKey: 'medicine',
    rotationId: 'r1',
    rotationName: 'تحضير حالة الباطنة — مجموعة (A) أ',
    memberIds: ['m1'],
    members: members.map((member) => ({ id: member.id, name: member.name, phone: member.phone })),
    status: 'scheduled',
    source: 'sheet',
    startIndex: 0,
    groupLabel: 'مجموعة (A) أ',
    previewOnly: false,
    explicitIndex: 6,
    ...overrides,
  };
}

const BASE = {
  mode: 'evening' as const,
  targetDate: '2026-12-23',
  todayDate: '2026-12-22',
  exams: [],
  settings: DEFAULT_SETTINGS,
};

describe('v2 layout', () => {
  it('never prints the long dash separator', () => {
    const text = buildMessageV2({
      ...BASE,
      tasks: [task()],
      plans: [],
    }).text;
    expect(text).not.toContain('━');
    expect(text).not.toContain('---');
  });

  it('puts the week in the title only', () => {
    const text = buildMessageV2({
      ...BASE,
      tasks: [task({ start_time: '09:30', end_time: '10:20', details: 'الأسبوع 4' })],
      plans: [],
    }).text;
    expect(text).toContain('(الأسبوع 4)');
    expect(text.match(/الأسبوع/g)?.length).toBe(1);
  });

  it('writes noon as م and puts times in backticks', () => {
    const text = buildMessageV2({
      ...BASE,
      tasks: [task({ title: 'طب الأسرة', start_time: '10:00', end_time: '12:00', location: 'مستشفى عصبية ونفسية' })],
      plans: [],
    }).text;
    expect(text).toContain('`10:00 ص – 12:00 م`');
  });

  it('prints a shared place once, under both periods', () => {
    const text = buildMessageV2({
      ...BASE,
      tasks: [
        task({ id: 'a', title: 'التخدير', start_time: '08:00', end_time: '10:00', location: 'مستشفى عصبية ونفسية' }),
        task({ id: 'b', title: 'طب الأسرة', start_time: '10:00', end_time: '12:00', location: 'مستشفى عصبية ونفسية' }),
      ],
      plans: [],
    }).text;
    expect(text.match(/مستشفى عصبية ونفسية/g)?.length).toBe(1);
  });

  it('merges an identical group distribution once, and splits it when it differs', () => {
    const location = 'حجرة 901 (أ) — حجرة 903 (ب)';
    const details = 'أ: د/ منال عز الدين | ب: د/ محمد فيصل | الأسبوع 4';
    const same = buildMessageV2({
      ...BASE,
      tasks: [
        task({ id: 'p2', title: 'الباطنة — الفترة الثانية (GD)', start_time: '09:30', end_time: '10:20', location, details }),
        task({ id: 'p3', title: 'الباطنة — الفترة الثالثة: السكنى العملي', start_time: '10:30', end_time: '12:00', location, details }),
      ],
      plans: [],
    }).text;
    expect(same.match(/مجموعة \(أ\)/g)?.length).toBe(1);
    expect(same.match(/د\/ منال عز الدين/g)?.length).toBe(1);

    const differ = buildMessageV2({
      ...BASE,
      tasks: [
        task({ id: 'p2', title: 'الباطنة — الفترة الثانية (GD)', start_time: '09:30', end_time: '10:20', location, details }),
        task({
          id: 'p3',
          title: 'الباطنة — الفترة الثالثة: السكنى العملي',
          start_time: '10:30',
          end_time: '12:00',
          location: 'حجرة 701 (أ) — حجرة 703 (ب)',
          details: 'أ: د/ سلمى مختار | ب: د/ هالة الشريف | الأسبوع 4',
        }),
      ],
      plans: [],
    }).text;
    expect(differ.match(/مجموعة \(أ\)/g)?.length).toBe(2);
  });

  it('prints no place line at all for a roaming period', () => {
    const text = buildMessageV2({
      ...BASE,
      tasks: [task({ title: 'الباطنة — الفترة الأولى: مرور بالقسم والعيادات ووحدة السكر', location: null })],
      plans: [],
    }).text;
    expect(text).not.toContain('📍');
    expect(text).not.toContain('المكان لسه مش محدد');
  });

  it('says the place is not set only for a session that needs a room', () => {
    const text = buildMessageV2({
      ...BASE,
      tasks: [
        task({
          title: 'الباطنة — الفترة الثالثة: السكنى العملي',
          category: 'practical',
          location: null,
        }),
      ],
      plans: [],
    }).text;
    expect(text).toContain('📍 المكان لسه مش محدد');
  });

  it('keeps the @mention on a case-prep name', () => {
    const result = buildMessageV2({ ...BASE, tasks: [task()], plans: [plan()] });
    expect(result.text).toContain('@201000000001');
    expect(result.mentions).toEqual(['201000000001@s.whatsapp.net']);
  });
  it('says the day is a rest day instead of printing an empty message', () => {
    const text = buildMessageV2({ ...BASE, tasks: [], plans: [] }).text;
    expect(text).toContain('مفيش جدول بكرة — يوم راحة 🌴');
  });

  it('names the OB/GYN session in the prep heading, not the combined title', () => {
    const discussion = buildMessageV2({
      ...BASE,
      tasks: [task()],
      plans: [
        plan({
          subjectKey: 'obgyn_discussion',
          taskTitle: 'نسا وتوليد — حالة/مناقشة',
          rotationName: 'مناقشة نسا',
          groupLabel: null,
        }),
      ],
    }).text;
    expect(discussion).toContain('مناقشة بكرة');

    const obgynCase = buildMessageV2({
      ...BASE,
      tasks: [task()],
      plans: [
        plan({ subjectKey: 'obgyn_case', taskTitle: 'نسا وتوليد — حالة/مناقشة', groupLabel: null }),
      ],
    }).text;
    expect(obgynCase).toContain('تحضير حالة نسا بكرة');
  });

  it('uses the morning wording when the run is the morning run', () => {
    const text = buildMessageV2({
      ...BASE,
      mode: 'morning',
      targetDate: '2026-12-23',
      tasks: [task()],
      plans: [],
    }).text;
    expect(text).toContain('صباح الخير');
    expect(text).toContain('جدول النهاردة');
    expect(text).not.toContain('جدول بكرة');
  });
});
