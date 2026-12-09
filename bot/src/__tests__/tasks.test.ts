import { describe, expect, it } from 'vitest';
import type { TaskRow } from '../types.js';
import { expandTasksForDate, occursOn, sortTasksForDisplay } from '../tasks.js';

function task(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 't1',
    task_date: '2026-12-01',
    title: 'الأطفال',
    subject_key: 'pediatrics',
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

describe('recurring tasks', () => {
  const weekly = task({
    id: 'weekly',
    task_date: '2026-12-01',
    recurring_weekday: 4, // Thursday
    recurring_until: '2027-01-31',
  });

  it('matches only its weekday', () => {
    expect(occursOn(weekly, '2026-12-10')).toBe(true); // Thursday
    expect(occursOn(weekly, '2026-12-09')).toBe(false); // Wednesday
  });

  it('never fires before the first occurrence or after recurring_until', () => {
    expect(occursOn(weekly, '2026-11-26')).toBe(false);
    expect(occursOn(weekly, '2027-02-04')).toBe(false);
  });

  it('a one-off task only matches its own date', () => {
    const single = task({ id: 'single', task_date: '2026-12-10' });
    expect(occursOn(single, '2026-12-10')).toBe(true);
    expect(occursOn(single, '2026-12-17')).toBe(false);
  });

  it('expands a recurring task onto the requested date', () => {
    const expanded = expandTasksForDate([weekly], '2026-12-17');
    expect(expanded).toHaveLength(1);
    expect(expanded[0]?.task_date).toBe('2026-12-17');
    expect(expanded[0]?.id).toBe('weekly');
  });

  it('mixes one-off and recurring tasks for the same date', () => {
    const extra = task({ id: 'extra', task_date: '2026-12-17', title: 'واجب', category: 'assignment', needs_case_prep: false });
    const expanded = expandTasksForDate([weekly, extra], '2026-12-17');
    expect(expanded.map((row) => row.id).sort()).toEqual(['extra', 'weekly']);
  });
});

describe('display order', () => {
  it('sorts by start time, then category, with untimed tasks last', () => {
    const lecture = task({ id: 'lecture', category: 'lecture', start_time: '12:00', end_time: '14:00' });
    const clinical = task({ id: 'clinical', start_time: '08:00', end_time: '10:00' });
    const untimed = task({ id: 'untimed', category: 'other', start_time: null, end_time: null, needs_case_prep: false });
    const sorted = sortTasksForDisplay([untimed, lecture, clinical]);
    expect(sorted.map((row) => row.id)).toEqual(['clinical', 'lecture', 'untimed']);
  });
});
