/**
 * Supabase access for the bot. The bot uses the service role key, so every
 * query here runs with full access; RLS is what keeps the dashboard and the
 * public views in check.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CommitItem,
  DayOverrideRow,
  ExamRow,
  MemberRow,
  RotationAssignmentRow,
  RotationDataset,
  RotationMemberRow,
  RotationRow,
  SendRunType,
  SendStatus,
  SettingsRow,
  TaskRow,
} from './types.js';
import { DEFAULT_SETTINGS } from './types.js';
import { addDays, normalizeTime } from './time.js';

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`متغير البيئة ${name} مش موجود. راجع .env أو أسرار GitHub.`);
  }
  return value.trim();
}

export function createServiceClient(): SupabaseClient {
  const url = requireEnv('SUPABASE_URL');
  const key = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function normalizeTaskRow(row: TaskRow): TaskRow {
  return {
    ...row,
    start_time: normalizeTime(row.start_time),
    end_time: normalizeTime(row.end_time),
  };
}

export async function loadSettings(client: SupabaseClient): Promise<SettingsRow> {
  const { data, error } = await client.from('settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw new Error(`فشل تحميل الإعدادات: ${error.message}`);
  if (!data) return { ...DEFAULT_SETTINGS };
  return { ...DEFAULT_SETTINGS, ...(data as Partial<SettingsRow>) };
}

export async function loadMembers(client: SupabaseClient): Promise<MemberRow[]> {
  const { data, error } = await client
    .from('members')
    .select('id,name,phone,nickname,list_order,active')
    .order('list_order', { ascending: true });
  if (error) throw new Error(`فشل تحميل الطلاب: ${error.message}`);
  return (data ?? []) as MemberRow[];
}

/** Tasks for one date, including recurring tasks that fall on it. */
export async function loadTasksForDate(client: SupabaseClient, date: string): Promise<TaskRow[]> {
  const { data, error } = await client
    .from('tasks')
    .select('*')
    .or(`task_date.eq.${date},recurring_weekday.not.is.null`)
    .order('start_time', { ascending: true, nullsFirst: false });
  if (error) throw new Error(`فشل تحميل جدول ${date}: ${error.message}`);
  return ((data ?? []) as TaskRow[]).map(normalizeTaskRow);
}

export async function loadExams(client: SupabaseClient): Promise<ExamRow[]> {
  const { data, error } = await client
    .from('exams')
    .select('id,title,exam_date,show_in_reminder,sort_order')
    .order('sort_order', { ascending: true });
  if (error) throw new Error(`فشل تحميل الامتحانات: ${error.message}`);
  return (data ?? []) as ExamRow[];
}

export async function loadDataset(
  client: SupabaseClient,
  fromDate: string,
  toDate: string,
): Promise<RotationDataset> {
  const [members, rotations, rotationMembers, assignments, dayOverrides] = await Promise.all([
    loadMembers(client),
    client.from('rotations').select('id,name,subject_key,students_per_slot,next_index,active'),
    client.from('rotation_members').select('id,rotation_id,member_id,position,active'),
    client
      .from('rotation_assignments')
      .select('id,task_id,rotation_id,target_date,member_ids,status,note')
      .gte('target_date', fromDate)
      .lte('target_date', toDate),
    client
      .from('day_overrides')
      .select('override_date,is_cancelled,reason,send_cancellation_notice')
      .gte('override_date', fromDate)
      .lte('override_date', toDate),
  ]);

  for (const [label, result] of [
    ['جداول الدور', rotations],
    ['أعضاء الدور', rotationMembers],
    ['تكليفات الدور', assignments],
    ['أيام الإجازة', dayOverrides],
  ] as const) {
    if (result.error) throw new Error(`فشل تحميل ${label}: ${result.error.message}`);
  }

  return {
    members,
    rotations: (rotations.data ?? []) as RotationRow[],
    rotationMembers: (rotationMembers.data ?? []) as RotationMemberRow[],
    assignments: (assignments.data ?? []) as RotationAssignmentRow[],
    dayOverrides: (dayOverrides.data ?? []) as DayOverrideRow[],
  };
}

export async function hasSent(
  client: SupabaseClient,
  runType: SendRunType,
  targetDate: string,
): Promise<boolean> {
  const { data, error } = await client
    .from('send_log')
    .select('id')
    .eq('run_type', runType)
    .eq('target_date', targetDate)
    .eq('status', 'sent')
    .limit(1);
  if (error) throw new Error(`فشل قراءة سجل الإرسال: ${error.message}`);
  return (data ?? []).length > 0;
}

export async function logSend(
  client: SupabaseClient,
  entry: {
    runType: SendRunType;
    targetDate: string;
    status: SendStatus;
    messageText?: string | null;
    error?: string | null;
  },
): Promise<void> {
  const { error } = await client.from('send_log').insert({
    run_type: entry.runType,
    target_date: entry.targetDate,
    status: entry.status,
    message_text: entry.messageText ?? null,
    error: entry.error ?? null,
  });
  if (error) {
    // A duplicate 'sent' row means another run won the race: that is the guard
    // working, not a failure.
    if (error.code === '23505') {
      console.log(`ℹ️ في سجل إرسال بالفعل لـ ${entry.runType} / ${entry.targetDate}`);
      return;
    }
    console.error(`⚠️ فشل تسجيل الإرسال: ${error.message}`);
  }
}

/** Atomic commit + pointer advance, done in one Postgres function. */
export async function commitRotations(
  client: SupabaseClient,
  targetDate: string,
  items: CommitItem[],
): Promise<void> {
  if (items.length === 0) return;
  const { error } = await client.rpc('commit_rotation_assignments', {
    p_target_date: targetDate,
    p_items: items,
  });
  if (error) throw new Error(`فشل تثبيت الدور: ${error.message}`);
}

export function datasetWindow(date: string): { from: string; to: string } {
  return { from: addDays(date, -1), to: addDays(date, 1) };
}
