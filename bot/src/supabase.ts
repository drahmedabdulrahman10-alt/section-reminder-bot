/**
 * Supabase access for the bot. The bot uses the service role key, so every
 * query here runs with full access; RLS is what keeps the dashboard and the
 * public views in check.
 */

import { readFileSync } from 'node:fs';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CommitItem,
  DayOverrideRow,
  ExamRow,
  MedicineRotationTable,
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
import type { PendingMessageRow } from './approval.js';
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

export async function loadAllTasks(client: SupabaseClient): Promise<TaskRow[]> {
  const { data, error } = await client.from('tasks').select('*');
  if (error) throw new Error(`فشل تحميل الجدول: ${error.message}`);
  return ((data ?? []) as TaskRow[]).map(normalizeTaskRow);
}

export async function loadAllDayOverrides(client: SupabaseClient): Promise<DayOverrideRow[]> {
  const { data, error } = await client.from('day_overrides').select('*');
  if (error) throw new Error(`فشل تحميل أيام الإجازة: ${error.message}`);
  return (data ?? []) as DayOverrideRow[];
}

export async function loadExams(client: SupabaseClient): Promise<ExamRow[]> {
  const { data, error } = await client
    .from('exams')
    .select('id,title,exam_date,show_in_reminder,sort_order')
    .order('sort_order', { ascending: true });
  if (error) throw new Error(`فشل تحميل الامتحانات: ${error.message}`);
  return (data ?? []) as ExamRow[];
}

/** The psychiatry sheet: the eight fixed Tuesday sessions shipped with the code. */
export function loadPsychiatryRotation(): MedicineRotationTable | undefined {
  try {
    const file = new URL('../data/psychiatry_rotation.json', import.meta.url);
    const raw = readFileSync(file, 'utf8');
    return JSON.parse(raw) as MedicineRotationTable;
  } catch {
    return undefined;
  }
}

/** The week-by-week medicine sheet shipped with the code. */
export function loadMedicineRotation(): MedicineRotationTable | undefined {
  try {
    const file = new URL('../data/medicine_rotation.json', import.meta.url);
    const raw = readFileSync(file, 'utf8');
    return JSON.parse(raw) as MedicineRotationTable;
  } catch {
    return undefined;
  }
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
    medicineRotation: loadMedicineRotation(),
    psychiatryRotation: loadPsychiatryRotation(),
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

  // The sheet named this week, so the pointer must land exactly on its next
  // position even if a previous week was never sent. The RPC advanced by the
  // number of students; this corrects it to the sheet's value.
  for (const item of items) {
    if (item.next_index == null) continue;
    const { error: indexError } = await client
      .from('rotations')
      .update({ next_index: item.next_index })
      .eq('id', item.rotation_id);
    if (indexError) throw new Error(`فشل ضبط مؤشر الدور: ${indexError.message}`);
  }
}

export function datasetWindow(date: string): { from: string; to: string } {
  return { from: addDays(date, -1), to: addDays(date, 1) };
}

// ── Approval gate ────────────────────────────────────────────────────────────

export interface PendingInput {
  runType: SendRunType;
  targetDate: string;
  messageText: string;
  parts: string[];
  mentions: string[];
  commitPayload: unknown[];
}

/**
 * Stores a composed message for approval. Returns created=false when an open
 * row already exists for the same run and date (the partial unique index does
 * the enforcing, so two hourly runs cannot queue the same message twice).
 */
export async function savePendingMessage(
  client: SupabaseClient,
  input: PendingInput,
): Promise<{ created: boolean; id: string }> {
  const { data, error } = await client
    .from('pending_messages')
    .insert({
      run_type: input.runType,
      target_date: input.targetDate,
      message_text: input.messageText,
      parts: input.parts,
      mentions: input.mentions,
      commit_payload: input.commitPayload,
      status: 'pending',
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      const { data: existing } = await client
        .from('pending_messages')
        .select('id')
        .eq('run_type', input.runType)
        .eq('target_date', input.targetDate)
        .in('status', ['pending', 'approved'])
        .maybeSingle();
      return { created: false, id: (existing as { id: string } | null)?.id ?? '' };
    }
    throw new Error(`فشل تخزين الرسالة للموافقة: ${error.message}`);
  }
  return { created: true, id: (data as { id: string }).id };
}

/**
 * The row that already decides this run type for this day, if any. A rejected or
 * sent row counts: the day is settled and must not be composed again.
 */
export async function findPendingForDay(
  client: SupabaseClient,
  runType: string,
  targetDate: string,
): Promise<{ id: string; status: string } | null> {
  const { data, error } = await client
    .from('pending_messages')
    .select('id, status')
    .eq('run_type', runType)
    .eq('target_date', targetDate)
    .in('status', ['pending', 'approved', 'sent', 'rejected'])
    .limit(1);
  if (error) throw new Error(`فشل قراءة حالة رسائل الموافقة: ${error.message}`);
  const rows = (data ?? []) as { id: string; status: string }[];
  return rows[0] ?? null;
}

export async function listPendingMessages(client: SupabaseClient): Promise<PendingMessageRow[]> {
  const { data, error } = await client
    .from('pending_messages')
    .select('*')
    .order('target_date', { ascending: true })
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(`فشل تحميل الرسائل المستنية: ${error.message}`);
  return (data ?? []) as PendingMessageRow[];
}

export async function listApproved(client: SupabaseClient): Promise<PendingMessageRow[]> {
  const { data, error } = await client
    .from('pending_messages')
    .select('*')
    .eq('status', 'approved')
    .order('created_at', { ascending: true })
    .limit(20);
  if (error) throw new Error(`فشل تحميل الرسائل المعتمدة: ${error.message}`);
  return (data ?? []) as PendingMessageRow[];
}

export async function getPendingMessage(
  client: SupabaseClient,
  id: string,
): Promise<PendingMessageRow | null> {
  const { data, error } = await client.from('pending_messages').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`فشل تحميل الرسالة: ${error.message}`);
  return (data as PendingMessageRow | null) ?? null;
}

export async function decidePending(
  client: SupabaseClient,
  id: string,
  status: 'approved' | 'rejected',
  decidedBy: string | null = null,
): Promise<void> {
  const { error } = await client
    .from('pending_messages')
    .update({ status, decided_at: new Date().toISOString(), decided_by: decidedBy })
    .eq('id', id);
  if (error) throw new Error(`فشل تسجيل القرار: ${error.message}`);
}

export async function markPendingSent(client: SupabaseClient, id: string): Promise<void> {
  const { error } = await client
    .from('pending_messages')
    .update({ status: 'sent', sent_at: new Date().toISOString(), send_error: null })
    .eq('id', id);
  if (error) throw new Error(`فشل تعليم الرسالة كمُرسلة: ${error.message}`);
}

export async function markPendingFailed(
  client: SupabaseClient,
  id: string,
  message: string,
): Promise<void> {
  const { error } = await client
    .from('pending_messages')
    .update({ status: 'failed', send_error: message })
    .eq('id', id);
  if (error) throw new Error(`فشل تعليم الرسالة كفاشلة: ${error.message}`);
}
