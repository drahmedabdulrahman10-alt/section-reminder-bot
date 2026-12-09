import { describe, expect, it } from 'vitest';
import type { ExamRow, PlannedAssignment, SettingsRow, TaskRow } from '../types.js';
import { DEFAULT_SETTINGS } from '../types.js';
import { buildMessage, formatTimeRange, splitMessage } from '../format.js';

const SETTINGS: SettingsRow = { ...DEFAULT_SETTINGS, group_name: 'سكشن A', section_label: 'مجموعة A' };

function task(id: string, overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id,
    task_date: '2026-12-11',
    title: 'الأطفال',
    subject_key: null,
    category: 'clinical_round',
    start_time: '08:00',
    end_time: '12:00',
    location: null,
    details: null,
    needs_case_prep: true,
    rotation_id: null,
    recurring_weekday: null,
    recurring_until: null,
    ...overrides,
  };
}

function plan(taskId: string, title: string, members: { id: string; name: string; phone: string | null }[]): PlannedAssignment {
  return {
    taskId,
    taskTitle: title,
    subjectKey: null,
    rotationId: 'r-default',
    rotationName: 'الدور العام',
    memberIds: members.map((member) => member.id),
    members,
    status: 'scheduled',
    source: 'preview',
    startIndex: 0,
  };
}

const EXAMS: ExamRow[] = [
  { id: 'e1', title: 'امتحان الميد تيرم', exam_date: '2026-12-24', show_in_reminder: true, sort_order: 0 },
];

const DAY_TASKS: TaskRow[] = [
  task('t-psy', { title: 'الطب النفسي', subject_key: 'psychiatry', start_time: '08:00', end_time: '10:00' }),
  task('t-ane', { title: 'التخدير', subject_key: 'anesthesia', start_time: '10:00', end_time: '12:00' }),
  task('t-lect', {
    title: 'الأطفال',
    category: 'lecture',
    start_time: '12:00',
    end_time: '14:00',
    location: 'مدرج رقم 1 بالمستشفى الجامعي (مدرج العظام)',
    needs_case_prep: false,
  }),
  task('t-hw', {
    title: 'واجب التخدير',
    category: 'assignment',
    start_time: null,
    end_time: null,
    needs_case_prep: false,
  }),
];

describe('message shape', () => {
  it('renders split clinical slots, the lecture, extras and the case-prep blocks', () => {
    const { text } = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: DAY_TASKS,
      plans: [
        plan('t-psy', 'الطب النفسي', [
          { id: 'm1', name: 'أحمد محمد', phone: '201012345678' },
          { id: 'm2', name: 'أحمد علي مهدي', phone: '201098765432' },
        ]),
      ],
      exams: EXAMS,
      settings: SETTINGS,
    });

    expect(text).toContain('📅 *جدول بكرة — الجمعة 11 ديسمبر*');
    expect(text).toContain('🩺 *العملي:*');
    expect(text).toContain('🕗 8:00 – 10:00 ص: *الطب النفسي*');
    expect(text).toContain('🕙 10:00 – 12:00 ص: *التخدير*');
    expect(text).toContain('🎓 *المحاضرات:*');
    expect(text).toContain('🕛 12:00 – 2:00 م: *الأطفال*');
    expect(text).toContain('📍 مدرج رقم 1 بالمستشفى الجامعي (مدرج العظام)');
    expect(text).toContain('📌 *مهام وتنبيهات إضافية:*');
    expect(text).toContain('• *واجب التخدير*');
    expect(text).toContain('📋 *الاتنين اللي عليهم تحضير حالة الطب النفسي بكرة:*');
    expect(text).toContain('1- @201012345678 (أحمد محمد)');
    expect(text).toContain('2- @201098765432 (أحمد علي مهدي)');
    // Countdowns are relative to the day the message is written (todayDate),
    // not to the day the message is about.
    expect(text).toContain('• باقي على امتحان الميد تيرم: *14 يوم*');
    expect(text).toContain('اللي عليه تحضير حالة يرد بـ 👍');
    // Clinical block comes before lectures, lectures before extras.
    expect(text.indexOf('العملي')).toBeLessThan(text.indexOf('المحاضرات'));
    expect(text.indexOf('المحاضرات')).toBeLessThan(text.indexOf('مهام وتنبيهات'));
  });

  it('renders one full 8-12 clinical slot', () => {
    const { text } = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1', { title: 'الأطفال', start_time: '08:00', end_time: '12:00' })],
      plans: [plan('t1', 'الأطفال', [{ id: 'm1', name: 'أحمد محمد', phone: '201012345678' }])],
      exams: [],
      settings: SETTINGS,
    });
    expect(text).toContain('🕗 8:00 – 12:00 ص: *الأطفال*');
  });

  it('uses the singular, dual and plural labels', () => {
    const base = {
      mode: 'evening' as const,
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      exams: [],
      settings: SETTINGS,
    };
    const one = buildMessage({
      ...base,
      plans: [plan('t1', 'الأطفال', [{ id: 'm1', name: 'أحمد', phone: null }])],
    });
    expect(one.text).toContain('📋 *اللي عليه تحضير حالة الأطفال بكرة:*');

    const three = buildMessage({
      ...base,
      plans: [
        plan('t1', 'الأطفال', [
          { id: 'm1', name: 'أحمد', phone: null },
          { id: 'm2', name: 'محمود', phone: null },
          { id: 'm3', name: 'سارة', phone: null },
        ]),
      ],
    });
    expect(three.text).toContain('📋 *اللي عليهم تحضير حالة الأطفال بكرة:*');
  });

  it('names only the OB/GYN session in the prep heading', () => {
    const three = [
      { id: 'm1', name: 'أحمد', phone: null },
      { id: 'm2', name: 'محمود', phone: null },
      { id: 'm3', name: 'سارة', phone: null },
    ];
    const base = {
      mode: 'evening' as const,
      targetDate: '2027-07-19',
      todayDate: '2027-07-18',
      tasks: [task('t1')],
      exams: [],
      settings: SETTINGS,
    };
    const caseMsg = buildMessage({
      ...base,
      plans: [{ ...plan('t1', 'نسا وتوليد — حالة', three), subjectKey: 'obgyn_case' }],
    });
    expect(caseMsg.text).toContain('📋 *اللي عليهم تحضير حالة نسا:*');

    const discMsg = buildMessage({
      ...base,
      plans: [{ ...plan('t1', 'نسا وتوليد — مناقشة', three), subjectKey: 'obgyn_discussion' }],
    });
    expect(discMsg.text).toContain('📋 *اللي عليهم مناقشة بكرا:*');
  });
});

describe('mentions', () => {
  it('keeps the mentions array in sync with the @phone tokens in the text', () => {
    const { text, mentions } = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      plans: [
        plan('t1', 'الأطفال', [
          { id: 'm1', name: 'أحمد محمد', phone: '201012345678' },
          { id: 'm2', name: 'منى إبراهيم', phone: '201055566677' },
        ]),
      ],
      exams: [],
      settings: SETTINGS,
    });
    expect(mentions).toEqual(['201012345678@s.whatsapp.net', '201055566677@s.whatsapp.net']);
    for (const mention of mentions) {
      const phone = mention.replace('@s.whatsapp.net', '');
      expect(text).toContain(`@${phone}`);
    }
  });

  it('falls back to a plain name when no phone is stored', () => {
    const { text, mentions } = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      plans: [plan('t1', 'الأطفال', [{ id: 'm1', name: 'أحمد محمد', phone: null }])],
      exams: [],
      settings: SETTINGS,
    });
    expect(text).toContain('1- أحمد محمد');
    expect(text).not.toContain('@');
    expect(mentions).toEqual([]);
  });
});

describe('modes and links', () => {
  it('uses the morning header', () => {
    const { text } = buildMessage({
      mode: 'morning',
      targetDate: '2026-12-10',
      todayDate: '2026-12-10',
      tasks: [task('t1', { task_date: '2026-12-10' })],
      plans: [],
      exams: [],
      settings: SETTINGS,
    });
    expect(text.startsWith('☀️ صباح الخير — جدول النهاردة — الخميس 10 ديسمبر')).toBe(true);
    expect(text).not.toContain('جدول بكرة');
  });

  it('adds the public week link only when the setting is on', () => {
    const withLink = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      plans: [],
      exams: [],
      settings: SETTINGS,
      publicUrl: 'https://example.com/week',
    });
    expect(withLink.text).toContain('🔗 جدول الأسبوع: https://example.com/week');

    const withoutLink = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      plans: [],
      exams: [],
      settings: { ...SETTINGS, public_view_enabled: false },
      publicUrl: 'https://example.com/week',
    });
    expect(withoutLink.text).not.toContain('جدول الأسبوع');
  });

  it('says the day is off when there are no tasks', () => {
    const { text } = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [],
      plans: [],
      exams: [],
      settings: SETTINGS,
    });
    expect(text).toContain('مفيش جدول بكرة — يوم راحة 🌴');
  });

  it('drops the confirm line and the week link on a rest day', () => {
    const rest = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-10',
      todayDate: '2026-12-09',
      tasks: [],
      plans: [],
      exams: [],
      settings: SETTINGS,
      publicUrl: 'https://example.com/week',
    });
    expect(rest.text).toContain('مفيش جدول بكرة — يوم راحة 🌴');
    expect(rest.text).not.toContain('رد بـ');
    expect(rest.text).not.toContain('جدول الأسبوع');

    const normal = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      plans: [],
      exams: [],
      settings: SETTINGS,
      publicUrl: 'https://example.com/week',
    });
    expect(normal.text).toContain('رد بـ');
    expect(normal.text).toContain('🔗 جدول الأسبوع: https://example.com/week');
  });

  it('hides exam countdowns when the setting is off or the exam has passed', () => {
    const { text } = buildMessage({
      mode: 'evening',
      targetDate: '2026-12-11',
      todayDate: '2026-12-10',
      tasks: [task('t1')],
      plans: [],
      exams: [
        { id: 'e1', title: 'امتحان فات', exam_date: '2026-12-01', show_in_reminder: true, sort_order: 0 },
      ],
      settings: SETTINGS,
    });
    expect(text).not.toContain('العد التنازلي');
  });
});

describe('formatting helpers', () => {
  it('formats time ranges', () => {
    expect(formatTimeRange('08:00', '10:00')).toBe('8:00 – 10:00 ص');
    expect(formatTimeRange('10:00', '12:00')).toBe('10:00 – 12:00 ص');
    expect(formatTimeRange('12:00', '14:00')).toBe('12:00 – 2:00 م');
    expect(formatTimeRange('11:00', '13:00')).toBe('11:00 ص – 1:00 م');
    expect(formatTimeRange(null, null)).toBe('');
  });

  it('splits long messages on line boundaries', () => {
    const line = 'سطر طويل شوية عشان نختبر التقسيم '.repeat(3);
    const text = Array.from({ length: 60 }, () => line).join('\n');
    const parts = splitMessage(text, 3000);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(3000);
    }
    expect(parts.join('\n').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
  });

  it('leaves a short message in one piece', () => {
    expect(splitMessage('مرحبا', 3000)).toEqual(['مرحبا']);
  });
});
