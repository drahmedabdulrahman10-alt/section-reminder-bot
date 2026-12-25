import { buildMessageV2 } from '@engine/format2';
import { planDate } from '@engine/rotation';
import { expandTasksForDate } from '@engine/tasks';
import { addDays, cairoToday } from '@engine/time';
import { countdownsForDate, planCountdowns, sendingDates } from '@engine/countdown';
import type { PlanDay, RotationDataset, SendRunType, TaskRow } from '@engine/types';
import type { AppData } from './data';
import { publicSiteUrl } from './supabase';

export interface DayMessage {
  text: string;
  mentions: string[];
  plan: PlanDay;
  tasks: TaskRow[];
}

export function datasetOf(data: AppData): RotationDataset {
  return {
    members: data.members,
    rotations: data.rotations,
    rotationMembers: data.rotationMembers,
    assignments: data.assignments,
    dayOverrides: data.dayOverrides,
  };
}

export function weekUrl(data: AppData): string | null {
  return data.settings.public_view_enabled ? `${publicSiteUrl()}/week` : null;
}

/** Same code path the bot uses, so the preview is character-for-character. */
export function buildDayMessage(
  data: AppData,
  targetDate: string,
  mode: SendRunType = 'evening',
): DayMessage {
  const dataset = datasetOf(data);
  const plan = planDate(targetDate, data.tasks, dataset);
  const tasks = expandTasksForDate(data.tasks, targetDate);
  const today = cairoToday();
  const dates: string[] = [];
  const lastExam = data.exams.map((exam) => exam.exam_date).sort().pop() ?? addDays(today, 120);
  for (let date = today; date <= lastExam; date = addDays(date, 1)) dates.push(date);
  const countdowns = countdownsForDate(
    planCountdowns(data.exams, sendingDates(data.tasks, data.dayOverrides, dates)),
    today,
  );
  const message = buildMessageV2({
    mode,
    targetDate,
    todayDate: today,
    tasks,
    plans: plan.plans,
    exams: data.exams,
    settings: data.settings,
    countdowns,
  });
  return { ...message, plan, tasks };
}
