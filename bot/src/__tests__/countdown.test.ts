import { describe, expect, it } from 'vitest';
import type { DayOverrideRow, ExamRow, TaskRow } from '../types.js';
import { countdownLabel, countdownsForDate, planCountdowns, sendingDates, upcomingExams } from '../countdown.js';

function exam(overrides: Partial<ExamRow> = {}): ExamRow {
  return {
    id: 'e1',
    title: 'امتحان الميد تيرم',
    exam_date: '2026-12-24',
    show_in_reminder: true,
    sort_order: 0,
    ...overrides,
  };
}

function task(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 't1',
    task_date: '2027-02-23',
    title: 'الباطنة',
    subject_key: 'medicine',
    category: 'clinical_round',
    start_time: '08:00',
    end_time: '10:00',
    location: null,
    details: null,
    needs_case_prep: false,
    rotation_id: null,
    recurring_weekday: null,
    recurring_until: null,
    ...overrides,
  };
}

function override(overrides: Partial<DayOverrideRow> = {}): DayOverrideRow {
  return {
    id: 'o1',
    override_date: '2027-02-23',
    is_cancelled: false,
    reason: null,
    send_cancellation_notice: true,
    ...overrides,
  } as DayOverrideRow;
}

describe('exam countdown', () => {
  it('labels a future exam in days', () => {
    expect(countdownLabel('2026-12-24', '2026-12-10')).toBe('14 يوم');
  });

  it('labels tomorrow, today and the two-day case', () => {
    expect(countdownLabel('2026-12-11', '2026-12-10')).toBe('بكرة!');
    expect(countdownLabel('2026-12-10', '2026-12-10')).toBe('النهاردة!');
    expect(countdownLabel('2026-12-12', '2026-12-10')).toBe('يومين');
    expect(countdownLabel('2026-12-15', '2026-12-10')).toBe('5 أيام');
  });

  it('hides past exams', () => {
    expect(countdownLabel('2026-12-09', '2026-12-10')).toBeNull();
  });

  it('appears only on the 50, 30 and 20 day milestones', () => {
    const midterm = [exam({ exam_date: '2027-03-14' })];
    expect(upcomingExams(midterm, '2027-01-21')).toEqual([]);
    expect(upcomingExams(midterm, '2027-01-22')).toEqual([]);
    expect(upcomingExams(midterm, '2027-01-23').map((item) => item.daysLeft)).toEqual([50]);
    expect(upcomingExams(midterm, '2027-01-24')).toEqual([]);
    expect(upcomingExams(midterm, '2027-02-11')).toEqual([]);
    expect(upcomingExams(midterm, '2027-02-12').map((item) => item.daysLeft)).toEqual([30]);
    expect(upcomingExams(midterm, '2027-02-21')).toEqual([]);
    expect(upcomingExams(midterm, '2027-02-22').map((item) => item.daysLeft)).toEqual([20]);
    expect(upcomingExams(midterm, '2027-02-23')).toEqual([]);
    expect(upcomingExams(midterm, '2027-03-10')).toEqual([]);
  });

  it('keeps the final silent until its own shape is decided', () => {
    const final = [exam({ id: 'final', title: 'امتحانات الفاينال', exam_date: '2027-08-15' })];
    expect(upcomingExams(final, '2027-06-26')).toEqual([]);
    expect(upcomingExams(final, '2027-07-26')).toEqual([]);
  });

  it('recognises a re-created midterm row by its title', () => {
    const rebuilt = [exam({ id: 'a-brand-new-uuid', title: 'امتحانات الميد تيرم', exam_date: '2027-03-14' })];
    expect(upcomingExams(rebuilt, '2027-02-22').map((item) => item.daysLeft)).toEqual([20]);
  });

  it('sorts two milestones on the same day soonest first and skips hidden exams', () => {
    const rows = [
      exam({ id: 'final', title: 'امتحانات الميد تيرم', exam_date: '2027-01-09', sort_order: 1 }),
      exam({ id: 'midterm', exam_date: '2026-12-30' }),
      exam({ id: 'hidden', title: 'امتحانات الميد تيرم', exam_date: '2027-01-19', show_in_reminder: false }),
      exam({ id: 'past', title: 'امتحان فات', exam_date: '2026-11-01' }),
    ];
    const result = upcomingExams(rows, '2026-12-10');
    expect(result.map((item) => item.exam.id)).toEqual(['midterm', 'final']);
    expect(result.map((item) => item.daysLeft)).toEqual([20, 30]);
  });
});

describe('snapping a milestone to a sending day', () => {
  const midterm = exam({ exam_date: '2027-03-14' });

  it('counts a day as sending only when the next day has a schedule', () => {
    const tasks = [task({ id: 'a', task_date: '2027-02-23' })];
    const days = sendingDates(tasks, [], ['2027-02-21', '2027-02-22', '2027-02-23']);
    expect([...days].sort()).toEqual(['2027-02-22']);
  });

  it('skips a day whose next day is cancelled', () => {
    const tasks = [task({ id: 'a', task_date: '2027-02-23' })];
    const days = sendingDates(tasks, [override({ override_date: '2027-02-23', is_cancelled: true })], ['2027-02-22']);
    expect([...days]).toEqual([]);
  });

  it('moves to the nearest sending day and prints the true number', () => {
    // Only Thursday 21 Jan and Monday 22 Feb carry a message around the 50 mark.
    const days = ['2027-01-21', '2027-02-22'];
    const plan = planCountdowns([midterm], days);
    const first = plan[0];
    expect(first.sendDate).toBe('2027-01-21');
    expect(first.daysLeft).toBe(52);
    expect(first.label).toBe('52 يوم');
    expect(first.milestone).toBe(50);
  });

  it('keeps the three in order and never on one day', () => {
    const days = ['2027-01-21', '2027-02-11', '2027-02-13', '2027-02-21', '2027-02-22', '2027-02-23'];
    const plan = planCountdowns([midterm], days);
    expect(plan.map((entry) => entry.sendDate)).toEqual(['2027-01-21', '2027-02-13', '2027-02-22']);
    expect(plan.map((entry) => entry.daysLeft)).toEqual([52, 29, 20]);
  });

  it('gives a sparse schedule to the nearest milestone only', () => {
    const plan = planCountdowns([midterm], ['2027-02-13']);
    expect(plan.map((entry) => entry.milestone)).toEqual([30]);
    expect(plan[0].daysLeft).toBe(29);
  });

  it('prints nothing on a day that carries no milestone', () => {
    const plan = planCountdowns([midterm], ['2027-01-21', '2027-02-13', '2027-02-22']);
    expect(countdownsForDate(plan, '2027-02-01')).toEqual([]);
    expect(countdownsForDate(plan, '2027-02-22').map((item) => item.label)).toEqual(['20 يوم']);
  });
});
