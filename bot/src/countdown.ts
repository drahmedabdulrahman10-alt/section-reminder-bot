/**
 * Exam countdown labels.
 *
 * The reference date is always a Cairo calendar date (YYYY-MM-DD), so the
 * countdown never flips a day early or late because of the runner's UTC clock.
 */

import type { ExamRow } from './types.js';
import { daysBetween } from './time.js';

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
