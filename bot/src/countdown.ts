/**
 * Exam countdown labels.
 *
 * The reference date is always a Cairo calendar date (YYYY-MM-DD), so the
 * countdown never flips a day early or late because of the runner's UTC clock.
 */

import type { DayOverrideRow, ExamRow, TaskRow } from './types.js';
import { addDays, daysBetween } from './time.js';
import { expandTasksForDate } from './tasks.js';

export interface ExamCountdown {
  exam: ExamRow;
  daysLeft: number;
  label: string;
}

/**
 * Arabic label for the days left. Returns null when the exam date has passed
 * (past exams are hidden from the reminder).
 */
export function countdownLabel(examDate: string, referenceDate: string): string | null {
  const daysLeft = daysBetween(referenceDate, examDate);
  if (daysLeft < 0) return null;
  if (daysLeft === 0) return 'النهاردة!';
  if (daysLeft === 1) return 'بكرة!';
  if (daysLeft === 2) return 'يومين';
  if (daysLeft <= 10) return `${daysLeft} أيام`;
  return `${daysLeft} يوم`;
}

/**
 * The countdown is a milestone notice, not a running clock. The midterm appears
 * on the three days it is 50, 30 and 20 days away and nowhere else: nothing in
 * between, nothing after 20, nothing daily as the date gets close.
 */
export const MIDTERM_MILESTONE_DAYS = [50, 30, 20] as const;

/**
 * Milestones per exam, keyed by `exams.id`.
 *
 * The final is deliberately absent: its shape is not decided yet, so it prints
 * nothing until its numbers are added here — a clean hook, not a guess. A
 * re-created midterm row is still recognised by its title.
 */
export const COUNTDOWN_MILESTONES_BY_EXAM: Record<string, readonly number[]> = {
  '58689fc9-8265-4c8e-bf29-6a8c3c1d9492': MIDTERM_MILESTONE_DAYS,
};

const MIDTERM_TITLE = /ميد\s*تيرم|الميد/;

/** The milestone days that apply to this exam; empty means it stays silent. */
export function milestonesForExam(exam: ExamRow): readonly number[] {
  const byId = COUNTDOWN_MILESTONES_BY_EXAM[exam.id];
  if (byId) return byId;
  return MIDTERM_TITLE.test(exam.title) ? MIDTERM_MILESTONE_DAYS : [];
}

/** Reminder-visible exams that hit one of their milestones today, soonest first. */
export function upcomingExams(exams: ExamRow[], referenceDate: string): ExamCountdown[] {
  return exams
    .filter((exam) => exam.show_in_reminder)
    .map((exam) => {
      const daysLeft = daysBetween(referenceDate, exam.exam_date);
      const label = countdownLabel(exam.exam_date, referenceDate);
      return label === null ? null : { exam, daysLeft, label };
    })
    .filter((item): item is ExamCountdown => item !== null)
    .filter((item) => milestonesForExam(item.exam).includes(item.daysLeft))
    .sort((a, b) => a.daysLeft - b.daysLeft || a.exam.sort_order - b.exam.sort_order);
}

/**
 * How far a milestone may slide to reach a day that actually carries a message.
 * He accepted a count that lands on 52 or 45 days instead of exactly 50, but a
 * milestone should not jump half a term to find a sending day.
 */
export const COUNTDOWN_SNAP_TOLERANCE_DAYS = 14;

export interface CountdownDay {
  /** Day the message goes out (the evening-before run). */
  sendDate: string;
  exam: ExamRow;
  /** True days left on that day — not the milestone number. */
  daysLeft: number;
  label: string;
  milestone: number;
}

/**
 * Days that actually carry a message: day D sends about D+1, so D counts when
 * the next day has a schedule and is not cancelled. Nothing is ever invented on
 * a day with no schedule.
 */
export function sendingDates(
  tasks: TaskRow[],
  dayOverrides: DayOverrideRow[],
  dates: string[],
): Set<string> {
  const cancelled = new Set(
    dayOverrides.filter((row) => row.is_cancelled).map((row) => row.override_date),
  );
  const sending = new Set<string>();
  for (const date of dates) {
    const target = addDays(date, 1);
    if (cancelled.has(target)) continue;
    if (expandTasksForDate(tasks, target).length === 0) continue;
    sending.add(date);
  }
  return sending;
}

/**
 * Each milestone snaps to the nearest day that carries a message, keeping the
 * milestones in order and never putting two on one day: the 50-day mark is
 * placed first, the next one may only land after it. The number printed is the
 * true remaining days on the chosen day.
 */
export function planCountdowns(
  exams: ExamRow[],
  sendingDays: Iterable<string>,
  toleranceDays: number = COUNTDOWN_SNAP_TOLERANCE_DAYS,
): CountdownDay[] {
  const days = [...sendingDays].sort();
  const out: CountdownDay[] = [];
  for (const exam of exams.filter((row) => row.show_in_reminder)) {
    const milestones = [...milestonesForExam(exam)].sort((a, b) => b - a);
    const byDay = new Map<string, CountdownDay>();
    for (const milestone of milestones) {
      let best: { sendDate: string; daysLeft: number; diff: number } | null = null;
      for (const day of days) {
        const daysLeft = daysBetween(day, exam.exam_date);
        if (daysLeft < 0) continue;
        const diff = Math.abs(daysLeft - milestone);
        if (diff > toleranceDays) continue;
        if (
          best === null ||
          diff < best.diff ||
          (diff === best.diff && daysLeft < best.daysLeft)
        ) {
          best = { sendDate: day, daysLeft, diff };
        }
      }
      if (!best) continue;
      const label = countdownLabel(exam.exam_date, best.sendDate);
      if (label === null) continue;
      const existing = byDay.get(best.sendDate);
      // Two milestones on one day: the one whose number the day actually shows
      // wins, so a message never carries two counts.
      if (existing && Math.abs(existing.daysLeft - existing.milestone) <= best.diff) continue;
      byDay.set(best.sendDate, {
        sendDate: best.sendDate,
        exam,
        daysLeft: best.daysLeft,
        label,
        milestone,
      });
    }
    // Keep them in order: as the dates advance, the milestone must shrink.
    let previous = Number.POSITIVE_INFINITY;
    for (const entry of [...byDay.values()].sort((a, b) => a.sendDate.localeCompare(b.sendDate))) {
      if (entry.milestone >= previous) continue;
      previous = entry.milestone;
      out.push(entry);
    }
  }
  return out.sort((a, b) => a.sendDate.localeCompare(b.sendDate) || a.exam.sort_order - b.exam.sort_order);
}

/** The countdown rows that belong in the message composed on `sendDate`. */
export function countdownsForDate(plan: CountdownDay[], sendDate: string): ExamCountdown[] {
  return plan
    .filter((entry) => entry.sendDate === sendDate)
    .map((entry) => ({ exam: entry.exam, daysLeft: entry.daysLeft, label: entry.label }))
    .sort((a, b) => a.daysLeft - b.daysLeft || a.exam.sort_order - b.exam.sort_order);
}
