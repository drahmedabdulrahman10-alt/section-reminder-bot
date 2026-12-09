import { buildMessage } from '@engine/format';
import { planDate } from '@engine/rotation';
import { expandTasksForDate } from '@engine/tasks';
import { cairoToday } from '@engine/time';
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
  const message = buildMessage({
    mode,
    targetDate,
    todayDate: cairoToday(),
    tasks,
    plans: plan.plans,
    exams: data.exams,
    settings: data.settings,
    publicUrl: weekUrl(data),
  });
  return { ...message, plan, tasks };
}
