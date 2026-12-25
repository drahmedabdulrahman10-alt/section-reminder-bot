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

/** Every committed row for a task and date: one per queue when queues run in parallel. */
function existingAssignments(
  dataset: RotationDataset,
  taskId: string,
  date: string,
): RotationAssignmentRow[] {
  return dataset.assignments.filter(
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
    groupLabel: rotationGroupLabel(dataset, rotation),
    previewOnly: false,
    explicitIndex: null,
  };
}

/** Arabic-tolerant name key, so a typed or pasted name still matches. */
export function normalizeArabicName(raw: string): string {
  return raw
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Short group label from the sheet, e.g. "مجموعة (A) أ". */
export function rotationGroupLabel(
  dataset: RotationDataset,
  rotation: RotationRow | undefined,
): string | null {
  if (!rotation) return null;
  const fromSheet = rotation.subject_key
    ? (dataset.medicineRotation?.groups[rotation.subject_key]?.label ??
      dataset.psychiatryRotation?.groups[rotation.subject_key]?.label)
    : undefined;
  if (fromSheet) return fromSheet;
  // Fallback: the part of the queue name after its dash, e.g. "مجموعة (A) أ".
  const parts = rotation.name.split(/[—–-]/);
  const tail = parts.length > 1 ? parts[parts.length - 1].trim() : '';
  return tail.length > 0 ? tail : null;
}

/**
 * Every queue a task draws from. A medicine round feeds the two parallel
 * medicine queues at once, which is why this returns a list rather than one.
 * An explicit tasks.rotation_id still wins and returns exactly that queue.
 */
export function matchingRotations(dataset: RotationDataset, task: TaskRow): ResolvedQueue[] {
  const active = dataset.rotations.filter((rotation) => rotation.active);
  if (task.rotation_id) {
    const exact = active.find((rotation) => rotation.id === task.rotation_id);
    if (exact) {
      const queue = activeQueue(dataset, exact.id);
      if (queue.length > 0) return [{ rotation: exact, queue }];
    }
  }
  if (!task.subject_key) {
    const fallback = active.find((rotation) => rotation.subject_key === null);
    const queue = fallback ? activeQueue(dataset, fallback.id) : [];
    return fallback && queue.length > 0 ? [{ rotation: fallback, queue }] : [];
  }
  const matched = active
    .filter(
      (rotation) =>
        rotation.subject_key === task.subject_key ||
        (rotation.subject_key?.startsWith(`${task.subject_key}_`) ?? false),
    )
    .sort((a, b) => (a.subject_key ?? '').localeCompare(b.subject_key ?? ''));
  const resolved = matched
    .map((rotation) => ({ rotation, queue: activeQueue(dataset, rotation.id) }))
    .filter((entry) => entry.queue.length > 0);
  if (resolved.length > 0) return resolved;
  const fallback = active.find((rotation) => rotation.subject_key === null);
  const queue = fallback ? activeQueue(dataset, fallback.id) : [];
  return fallback && queue.length > 0 ? [{ rotation: fallback, queue }] : [];
}

/**
 * The sheet row that governs a discussion date, when a sheet covers it. The
 * medicine sheet and the psychiatry sheet are both looked up; a date belongs to
 * at most one of them.
 */
export function sheetWeekFor(dataset: RotationDataset, date: string) {
  return (
    dataset.medicineRotation?.weeks.find((week) => week.discussion_date === date) ??
    dataset.psychiatryRotation?.weeks.find((week) => week.discussion_date === date) ??
    null
  );
}

/** Members whose name matches, tolerating a trailing or missing name token. */
export function membersByNames(dataset: RotationDataset, names: string[]): MemberRow[] {
  const active = dataset.members.filter((member) => member.active);
  const picked: MemberRow[] = [];
  for (const name of names) {
    const key = normalizeArabicName(name);
    let match = active.find((member) => normalizeArabicName(member.name) === key);
    if (!match) {
      match = active.find((member) => {
        const candidate = normalizeArabicName(member.name);
        return candidate.startsWith(`${key} `) || key.startsWith(`${candidate} `);
      });
    }
    if (match) picked.push(match);
  }
  return picked;
}

function planWithCursor(
  date: string,
  tasks: TaskRow[],
  dataset: RotationDataset,
  cursor: Map<string, number>,
): PlannedAssignment[] {
  const prepTasks = sortTasksForDisplay(tasks.filter((task) => task.needs_case_prep));
  const plans: PlannedAssignment[] = [];
  const sheet = sheetWeekFor(dataset, date);

  for (const task of prepTasks) {
    const queues = matchingRotations(dataset, task);

    // The sheet owns its week: it is read before any stored assignment, so a
    // parallel round still shows every group even though only one assignment
    // row can exist per task and date.
    const sheetCoversTask =
      Boolean(sheet) &&
      queues.some(
        (entry) => entry.rotation.subject_key && sheet?.[entry.rotation.subject_key as keyof typeof sheet],
      );

    if (!sheetCoversTask) {
      const existing = existingAssignments(dataset, task.id, date);
      if (existing.length > 0) {
        for (const assignment of existing) plans.push(fromExisting(dataset, task, assignment));
        continue;
      }
    }

    if (queues.length === 0) continue;

    for (const { rotation, queue } of queues) {
      // The sheet is authoritative for the week it covers; the pointer is the
      // fallback for every other week.
      const sheetGroup =
        sheet && rotation.subject_key ? sheet[rotation.subject_key as keyof typeof sheet] : null;
      const sheetPositions =
        sheetGroup && typeof sheetGroup === 'object' && 'names' in sheetGroup
          ? (sheetGroup as { names: string[]; positions: number[] })
          : null;

      if (sheetPositions && sheetPositions.names.length > 0) {
        const members = membersByNames(dataset, sheetPositions.names);
        // A partial match means the roster is missing students: skip the group
        // rather than send a half-right list or advance a pointer on it.
        if (members.length !== sheetPositions.names.length) {
          console.warn(
            `⚠️ شيت الباطنة ${date}: ${members.length}/${sheetPositions.names.length} اسم موجود في الطلاب — المجموعة ${rotation.name} اتخطت.`,
          );
          continue;
        }
        plans.push({
          taskId: task.id,
          taskTitle: task.title,
          subjectKey: task.subject_key,
          rotationId: rotation.id,
          rotationName: rotation.name,
          memberIds: members.map((member) => member.id),
          members: members.map(toPlannedMember),
          status: 'scheduled',
          source: 'sheet',
          startIndex: rotation.next_index,
          groupLabel: rotationGroupLabel(dataset, rotation),
          previewOnly: false,
          explicitIndex: sheetPositions.positions[sheetPositions.positions.length - 1] ?? null,
        });
        continue;
      }

      const startIndex = cursor.get(rotation.id) ?? rotation.next_index;
      const picked = pickMembers(queue, startIndex, rotation.students_per_slot);
      if (picked.length === 0) continue;
      cursor.set(rotation.id, startIndex + picked.length);
      // The pointer is written explicitly after the commit, not left to the
      // RPC: two queues can share one task and date, and the RPC stores only
      // the first of them, so its own advance would miss the second queue.
      const nextIndex = queue.length > 0 ? (startIndex + picked.length) % queue.length : null;
      plans.push({
        taskId: task.id,
        taskTitle: task.title,
        subjectKey: task.subject_key,
        rotationId: rotation.id,
        rotationName: rotation.name,
        memberIds: picked.map((member) => member.id),
        members: picked.map(toPlannedMember),
        status: 'scheduled',
        source: 'preview',
        startIndex,
        groupLabel: rotationGroupLabel(dataset, rotation),
        previewOnly: false,
        explicitIndex: nextIndex,
      });
    }
  }

  return plans;
}

/**
 * The evening-before alert: the students who will present tomorrow's medicine
 * round.
 *
 * NOT used by the live message since 25 Dec 2026: he asked for the medicine
 * names to appear only in the message that describes the round itself (the
 * Tuesday message for Wednesday), where the case-prep block already names them.
 * Kept because it is the same planner call, so re-enabling it is two lines.
 */
export function planAlerts(
  date: string,
  tasks: TaskRow[],
  dataset: RotationDataset,
): PlannedAssignment[] {
  const nextDate = addDays(date, 1);
  const nextTasks = expandTasksForDate(tasks, nextDate).filter(
    (task) => task.needs_case_prep && task.subject_key === 'medicine',
  );
  if (nextTasks.length === 0) return [];
  const override = dataset.dayOverrides.find((row) => row.override_date === nextDate);
  if (override?.is_cancelled) return [];
  const planned = planWithCursor(nextDate, nextTasks, dataset, new Map<string, number>());
  return planned
    .filter((plan) => plan.memberIds.length > 0)
    .map((plan) => ({ ...plan, previewOnly: true }));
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
    .filter(
      (plan) =>
        !plan.previewOnly &&
        (plan.source === 'preview' || plan.source === 'sheet') &&
        plan.memberIds.length > 0,
    )
    .map((plan) => ({
      task_id: plan.taskId,
      rotation_id: plan.rotationId,
      member_ids: plan.memberIds,
      ...(plan.explicitIndex !== null ? { next_index: plan.explicitIndex } : {}),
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
