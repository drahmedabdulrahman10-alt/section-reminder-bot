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
 * The block stays out of the message until the nearest exam is this close, so a
 * long runway is not repeated every day. The user asked for the countdown to
 * return 50 days before the midterm; after the midterm the same rule applies to
 * the next exam. Nothing has to be switched back on by hand.
 */
export const COUNTDOWN_VISIBLE_FROM_DAYS = 50;

/** Reminder-visible exams with their countdown, soonest first. */
export function upcomingExams(
  exams: ExamRow[],
  referenceDate: string,
  visibleFromDays: number = COUNTDOWN_VISIBLE_FROM_DAYS,
): ExamCountdown[] {
  const items = exams
    .filter((exam) => exam.show_in_reminder)
    .map((exam) => {
      const daysLeft = daysBetween(referenceDate, exam.exam_date);
      const label = countdownLabel(exam.exam_date, referenceDate);
      return label === null ? null : { exam, daysLeft, label };
    })
    .filter((item): item is ExamCountdown => item !== null)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.exam.sort_order - b.exam.sort_order);
  const nearest = items[0];
  if (!nearest) return items;
  return nearest.daysLeft > visibleFromDays ? [] : items;
}
