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

/** Reminder-visible exams with their countdown, soonest first. */
export function upcomingExams(exams: ExamRow[], referenceDate: string): ExamCountdown[] {
  return exams
    .filter((exam) => exam.show_in_reminder)
    .map((exam) => {
      const daysLeft = daysBetween(referenceDate, exam.exam_date);
      const label = countdownLabel(exam.exam_date, referenceDate);
      return label === null ? null : { exam, daysLeft, label };
    })
    .filter((item): item is ExamCountdown => item !== null)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.exam.sort_order - b.exam.sort_order);
}
