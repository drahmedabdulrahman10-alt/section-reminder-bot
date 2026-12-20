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

  it('stays quiet until the nearest exam is 50 days away', () => {
    const far = [exam({ exam_date: '2027-03-14' })];
    expect(upcomingExams(far, '2026-12-20')).toEqual([]);
    expect(upcomingExams(far, '2027-01-22')).toEqual([]);
    const atThreshold = upcomingExams(far, '2027-01-23');
    expect(atThreshold.map((item) => item.daysLeft)).toEqual([50]);
  });

  it('sorts upcoming exams soonest first and skips hidden ones', () => {
    const rows = [
      exam({ id: 'final', title: 'امتحان الفاينل', exam_date: '2027-01-15', sort_order: 1 }),
      exam({ id: 'midterm', exam_date: '2026-12-24' }),
      exam({ id: 'hidden', title: 'امتحان قديم', exam_date: '2026-12-20', show_in_reminder: false }),
      exam({ id: 'past', title: 'امتحان فات', exam_date: '2026-11-01' }),
    ];
    const result = upcomingExams(rows, '2026-12-10');
    expect(result.map((item) => item.exam.id)).toEqual(['midterm', 'final']);
    expect(result[0]?.label).toBe('14 يوم');
  });
});
