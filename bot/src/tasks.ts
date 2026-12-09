/**
 * Task helpers: recurring-task expansion and display ordering.
 */

import type { TaskRow } from './types.js';
import { normalizeTime, timeToMinutes, weekdayIndex } from './time.js';

const CATEGORY_ORDER: Record<string, number> = {
  clinical_round: 0,
  practical: 1,
  lecture: 2,
  exam: 3,
  assignment: 4,
  bring_item: 5,
  other: 6,
};

/** True when a recurring task (task_date = first occurrence) also happens on `date`. */
export function occursOn(task: TaskRow, date: string): boolean {
  if (task.recurring_weekday === null) return task.task_date === date;
  if (task.recurring_weekday !== weekdayIndex(date)) return false;
  if (date < task.task_date) return false;
  if (task.recurring_until !== null && date > task.recurring_until) return false;
  return true;
}

/**
 * All tasks that belong to `date`: exact-date tasks plus recurring ones,
 * re-dated to `date` so rotation assignments (unique on task_id + date) stay
 * distinct per occurrence.
 */
export function expandTasksForDate(tasks: TaskRow[], date: string): TaskRow[] {
  return tasks
    .filter((task) => occursOn(task, date))
    .map((task) => (task.task_date === date ? task : { ...task, task_date: date }));
}

/** Sorts by start time, then category, then title. Tasks without a time go last. */
export function sortTasksForDisplay(tasks: TaskRow[]): TaskRow[] {
  return [...tasks].sort((a, b) => {
    const aStart = timeToMinutes(a.start_time);
    const bStart = timeToMinutes(b.start_time);
    if (aStart === null && bStart !== null) return 1;
    if (aStart !== null && bStart === null) return -1;
    if (aStart !== null && bStart !== null && aStart !== bStart) return aStart - bStart;
    const aCat = CATEGORY_ORDER[a.category] ?? 99;
    const bCat = CATEGORY_ORDER[b.category] ?? 99;
    if (aCat !== bCat) return aCat - bCat;
    return a.title.localeCompare(b.title, 'ar');
  });
}

/** Postgres hands back `08:00:00`; normalize a whole row for display. */
export function normalizeTask(task: TaskRow): TaskRow {
  return {
    ...task,
    start_time: normalizeTime(task.start_time),
    end_time: normalizeTime(task.end_time),
  };
}
