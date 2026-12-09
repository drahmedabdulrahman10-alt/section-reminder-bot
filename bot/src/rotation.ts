/**
 * Auto-rotation engine for clinical case preparation.
 *
 * Pure and deterministic: it reads a plain dataset and returns the students
 * each task should get. Nothing here touches the database or advances a
 * pointer; `send.ts` commits the returned payload only after WhatsApp accepted
 * the message, and the commit is atomic inside Postgres.
 */

import type {
  CommitItem,
  MemberRow,
  PlannedAssignment,
  PlanDay,
  RotationAssignmentRow,
  RotationDataset,
  RotationRow,
  TaskRow,
} from './types.js';
import { addDays } from './time.js';
import { expandTasksForDate, sortTasksForDisplay } from './tasks.js';

export interface ResolvedQueue {
  rotation: RotationRow;
  queue: MemberRow[];
}

/** Ordered, active members of a rotation queue. */
export function activeQueue(dataset: RotationDataset, rotationId: string): MemberRow[] {
  const membersById = new Map(dataset.members.map((member) => [member.id, member]));
  return dataset.rotationMembers
    .filter((row) => row.rotation_id === rotationId && row.active)
    .slice()
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((row) => membersById.get(row.member_id))
    .filter((member): member is MemberRow => Boolean(member) && member!.active);
}

/**
 * Which rotation serves a task:
 *   1. the explicit `tasks.rotation_id`
 *   2. a rotation whose `subject_key` matches the task
 *   3. the default queue (`subject_key IS NULL`)
 * A queue with no active members falls back to the default queue.
 */
export function resolveQueue(dataset: RotationDataset, task: TaskRow): ResolvedQueue | null {
  const active = dataset.rotations.filter((rotation) => rotation.active);
  const byId = task.rotation_id ? active.find((rotation) => rotation.id === task.rotation_id) : undefined;
  const bySubject = task.subject_key
    ? active.find((rotation) => rotation.subject_key === task.subject_key)
    : undefined;
  const fallback = active.find((rotation) => rotation.subject_key === null);

  const candidates = [byId, bySubject, fallback].filter(
    (rotation): rotation is RotationRow => rotation !== undefined,
  );

  for (const rotation of candidates) {
    const queue = activeQueue(dataset, rotation.id);
    if (queue.length > 0) return { rotation, queue };
  }
  return null;
}

/** `count` members starting at `startIndex`, wrapping around without repeats. */
export function pickMembers(queue: MemberRow[], startIndex: number, count: number): MemberRow[] {
  const total = queue.length;
  if (total === 0 || count <= 0) return [];
  const take = Math.min(count, total);
  const start = ((startIndex % total) + total) % total;
  const picked: MemberRow[] = [];
  for (let offset = 0; offset < take; offset += 1) {
    const member = queue[(start + offset) % total];
    if (member) picked.push(member);
  }
  return picked;
}

function toPlannedMember(member: MemberRow): { id: string; name: string; phone: string | null } {
  return { id: member.id, name: member.name, phone: member.phone };
}

function existingAssignment(
  dataset: RotationDataset,
  taskId: string,
  date: string,
): RotationAssignmentRow | undefined {
  return dataset.assignments.find(
    (row) =>
      row.task_id === taskId &&
      row.target_date === date &&
      (row.status === 'committed' || row.status === 'overridden'),
  );
}

function fromExisting(
  dataset: RotationDataset,
  task: TaskRow,
  assignment: RotationAssignmentRow,
): PlannedAssignment {
  const membersById = new Map(dataset.members.map((member) => [member.id, member]));
  const rotation = dataset.rotations.find((row) => row.id === assignment.rotation_id);
  return {
    taskId: task.id,
    taskTitle: task.title,
    subjectKey: task.subject_key,
    rotationId: assignment.rotation_id,
    rotationName: rotation?.name ?? '',
    memberIds: assignment.member_ids,
    members: assignment.member_ids
      .map((id) => membersById.get(id))
      .filter((member): member is MemberRow => Boolean(member))
      .map(toPlannedMember),
    status: assignment.status,
    source: 'existing',
    startIndex: rotation?.next_index ?? 0,
  };
}

function planWithCursor(
  date: string,
  tasks: TaskRow[],
  dataset: RotationDataset,
  cursor: Map<string, number>,
): PlannedAssignment[] {
  const prepTasks = sortTasksForDisplay(tasks.filter((task) => task.needs_case_prep));
  const plans: PlannedAssignment[] = [];

  for (const task of prepTasks) {
    const existing = existingAssignment(dataset, task.id, date);
    if (existing) {
      plans.push(fromExisting(dataset, task, existing));
      continue;
    }

    const resolved = resolveQueue(dataset, task);
    if (!resolved) continue;

    const startIndex = cursor.get(resolved.rotation.id) ?? resolved.rotation.next_index;
    const picked = pickMembers(
      resolved.queue,
      startIndex,
      resolved.rotation.students_per_slot,
    );
    if (picked.length === 0) continue;

    cursor.set(resolved.rotation.id, startIndex + picked.length);
    plans.push({
      taskId: task.id,
      taskTitle: task.title,
      subjectKey: task.subject_key,
      rotationId: resolved.rotation.id,
      rotationName: resolved.rotation.name,
      memberIds: picked.map((member) => member.id),
      members: picked.map(toPlannedMember),
      status: 'scheduled',
      source: 'preview',
      startIndex,
    });
  }

  return plans;
}

/**
 * Plan one date. A cancelled day returns no assignments at all, which is what
 * protects the rotation: nothing is committed, so `next_index` never moves.
 */
export function planDate(date: string, tasks: TaskRow[], dataset: RotationDataset): PlanDay {
  const override = dataset.dayOverrides.find((row) => row.override_date === date);
  if (override?.is_cancelled) {
    return { date, cancelled: true, cancelReason: override.reason, plans: [] };
  }
  const dayTasks = expandTasksForDate(tasks, date);
  return {
    date,
    cancelled: false,
    cancelReason: override?.reason ?? null,
    plans: planWithCursor(date, dayTasks, dataset, new Map<string, number>()),
  };
}

/**
 * Plan several consecutive days with one shared cursor, so a preview of the
 * coming week does not show the same students twice when two tasks share a
 * queue.
 */
export function planRange(
  fromDate: string,
  days: number,
  tasks: TaskRow[],
  dataset: RotationDataset,
): PlanDay[] {
  const cursor = new Map<string, number>();
  const result: PlanDay[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(fromDate, offset);
    const override = dataset.dayOverrides.find((row) => row.override_date === date);
    if (override?.is_cancelled) {
      result.push({ date, cancelled: true, cancelReason: override.reason, plans: [] });
      continue;
    }
    const dayTasks = expandTasksForDate(tasks, date);
    result.push({
      date,
      cancelled: false,
      cancelReason: override?.reason ?? null,
      plans: planWithCursor(date, dayTasks, dataset, cursor),
    });
  }
  return result;
}

/** Payload for the atomic commit RPC: only rows this run newly planned. */
export function commitPayload(plans: PlannedAssignment[]): CommitItem[] {
  return plans
    .filter((plan) => plan.source === 'preview' && plan.memberIds.length > 0)
    .map((plan) => ({
      task_id: plan.taskId,
      rotation_id: plan.rotationId,
      member_ids: plan.memberIds,
    }));
}

/** Next `rounds` windows of a queue, for the dashboard's rotation preview. */
export function nextRounds(
  dataset: RotationDataset,
  rotationId: string,
  rounds: number,
): { round: number; members: MemberRow[] }[] {
  const rotation = dataset.rotations.find((row) => row.id === rotationId);
  const queue = activeQueue(dataset, rotationId);
  if (!rotation || queue.length === 0) return [];
  const size = Math.max(1, rotation.students_per_slot);
  const result: { round: number; members: MemberRow[] }[] = [];
  for (let round = 0; round < rounds; round += 1) {
    result.push({
      round: round + 1,
      members: pickMembers(queue, rotation.next_index + round * size, size),
    });
  }
  return result;
}

/**
 * Replacement for an absent student: the first member after the assigned
 * window who is not already assigned, wrapping around the queue.
 */
export function replacementFor(
  dataset: RotationDataset,
  rotationId: string,
  assignedIds: string[],
  absentId: string,
): MemberRow | null {
  const queue = activeQueue(dataset, rotationId);
  if (queue.length === 0) return null;
  const lastIndex = assignedIds.reduce((acc, id) => {
    const index = queue.findIndex((member) => member.id === id);
    return index > acc ? index : acc;
  }, queue.findIndex((member) => member.id === absentId));
  for (let step = 1; step <= queue.length; step += 1) {
    const candidate = queue[(Math.max(lastIndex, 0) + step) % queue.length];
    if (candidate && candidate.id !== absentId && !assignedIds.includes(candidate.id)) {
      return candidate;
    }
  }
  return null;
}

/** Swaps two queue positions and returns the rows to persist. */
export function swapPositions(
  dataset: RotationDataset,
  rotationId: string,
  firstMemberId: string,
  secondMemberId: string,
): { id: string; position: number }[] {
  const rows = dataset.rotationMembers.filter((row) => row.rotation_id === rotationId);
  const first = rows.find((row) => row.member_id === firstMemberId);
  const second = rows.find((row) => row.member_id === secondMemberId);
  if (!first || !second) return [];
  return [
    { id: first.id, position: second.position },
    { id: second.id, position: first.position },
  ];
}
