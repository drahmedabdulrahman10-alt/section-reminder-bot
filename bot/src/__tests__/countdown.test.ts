import { describe, expect, it } from 'vitest';
import type { ExamRow } from '../types.js';
import { countdownLabel, upcomingExams } from '../countdown.js';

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
