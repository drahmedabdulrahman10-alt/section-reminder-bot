import { describe, expect, it } from 'vitest';
import type {
  MemberRow,
  RotationAssignmentRow,
  RotationDataset,
  RotationMemberRow,
  RotationRow,
  TaskRow,
} from '../types.js';
import {
  activeQueue,
  commitPayload,
  nextRounds,
  pickMembers,
  planDate,
  planRange,
  replacementFor,
  resolveQueue,
  swapPositions,
} from '../rotation.js';

function member(id: string, name: string, order: number, active = true): MemberRow {
  return { id, name, phone: `2010000000${order}`, nickname: null, list_order: order, active };
}

const MEMBERS: MemberRow[] = [
  member('m1', 'أحمد محمد', 1),
  member('m2', 'محمود علي', 2),
  member('m3', 'سارة حسن', 3),
  member('m4', 'منى إبراهيم', 4),
  member('m5', 'خالد فتحي', 5),
  member('m6', 'هالة سامي', 6, false),
];

const ROTATIONS: RotationRow[] = [
  { id: 'r-default', name: 'الدور العام', subject_key: null, students_per_slot: 2, next_index: 0, active: true },
  { id: 'r-peds', name: 'تحضير حالات الأطفال', subject_key: 'pediatrics', students_per_slot: 1, next_index: 1, active: true },
];

function queueRows(rotationId: string): RotationMemberRow[] {
  return MEMBERS.map((row, index) => ({
    id: `${rotationId}-${row.id}`,
    rotation_id: rotationId,
    member_id: row.id,
    position: index + 1,
    active: true,
  }));
}

function dataset(overrides: Partial<RotationDataset> = {}): RotationDataset {
  return {
    members: MEMBERS,
    rotations: ROTATIONS,
    rotationMembers: [...queueRows('r-default'), ...queueRows('r-peds')],
    assignments: [],
    dayOverrides: [],
    ...overrides,
  };
}

function task(id: string, overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id,
    task_date: '2026-12-10',
    title: 'الأطفال',
    subject_key: null,
    category: 'clinical_round',
    start_time: '08:00',
    end_time: '12:00',
    location: null,
    details: null,
    needs_case_prep: true,
    rotation_id: null,
    recurring_weekday: null,
    recurring_until: null,
    ...overrides,
  };
}

describe('rotation queue', () => {
  it('keeps only active members in position order', () => {
    const queue = activeQueue(dataset(), 'r-default');
    expect(queue.map((row) => row.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
  });

  it('wraps around cleanly', () => {
    const queue = activeQueue(dataset(), 'r-default');
    expect(pickMembers(queue, 4, 2).map((row) => row.id)).toEqual(['m5', 'm1']);
    expect(pickMembers(queue, 0, 2).map((row) => row.id)).toEqual(['m1', 'm2']);
  });

  it('never repeats a student when students_per_slot exceeds the queue', () => {
    const queue = activeQueue(dataset(), 'r-default');
    const picked = pickMembers(queue, 0, 10);
    expect(picked).toHaveLength(5);
    expect(new Set(picked.map((row) => row.id)).size).toBe(5);
  });

  it('resolves an explicit rotation, then subject_key, then the default queue', () => {
    const ds = dataset();
    expect(resolveQueue(ds, task('t1', { rotation_id: 'r-peds' }))?.rotation.id).toBe('r-peds');
    expect(resolveQueue(ds, task('t2', { subject_key: 'pediatrics' }))?.rotation.id).toBe('r-peds');
    expect(resolveQueue(ds, task('t3', { subject_key: 'anatomy' }))?.rotation.id).toBe('r-default');
    expect(resolveQueue(ds, task('t4'))?.rotation.id).toBe('r-default');
  });

  it('falls back to the default queue when a subject queue has nobody active', () => {
    const ds = dataset();
    ds.rotationMembers = ds.rotationMembers.map((row) =>
      row.rotation_id === 'r-peds' ? { ...row, active: false } : row,
    );
    expect(resolveQueue(ds, task('t1', { subject_key: 'pediatrics' }))?.rotation.id).toBe('r-default');
  });
});

describe('planning a day', () => {
  it('assigns the next students without mutating next_index', () => {
    const ds = dataset();
    const plan = planDate('2026-12-10', [task('t1')], ds);
    expect(plan.cancelled).toBe(false);
    expect(plan.plans[0]?.memberIds).toEqual(['m1', 'm2']);
    expect(plan.plans[0]?.source).toBe('preview');
    expect(plan.plans[0]?.status).toBe('scheduled');
    expect(ds.rotations[0]?.next_index).toBe(0);
  });

  it('gives two tasks on the same queue different students', () => {
    const plan = planDate(
      '2026-12-10',
      [task('t1', { start_time: '08:00', end_time: '10:00' }), task('t2', { start_time: '10:00', end_time: '12:00' })],
      dataset(),
    );
    expect(plan.plans.map((row) => row.memberIds)).toEqual([
      ['m1', 'm2'],
      ['m3', 'm4'],
    ]);
  });

  it('does not assign anything on a cancelled day', () => {
    const ds = dataset({
      dayOverrides: [
        { override_date: '2026-12-10', is_cancelled: true, reason: 'إجازة رسمية', send_cancellation_notice: false },
      ],
    });
    const plan = planDate('2026-12-10', [task('t1')], ds);
    expect(plan.cancelled).toBe(true);
    expect(plan.plans).toEqual([]);
    expect(commitPayload(plan.plans)).toEqual([]);
  });

  it('keeps a manual override instead of recomputing it', () => {
    const assignment: RotationAssignmentRow = {
      id: 'a1',
      task_id: 't1',
      rotation_id: 'r-default',
      target_date: '2026-12-10',
      member_ids: ['m4', 'm5'],
      status: 'overridden',
      note: 'تبديل',
    };
    const ds = dataset({ assignments: [assignment] });
    const plan = planDate('2026-12-10', [task('t1'), task('t2', { start_time: '10:00', end_time: '12:00' })], ds);
    expect(plan.plans[0]?.source).toBe('existing');
    expect(plan.plans[0]?.memberIds).toEqual(['m4', 'm5']);
    expect(plan.plans[0]?.status).toBe('overridden');
    // The override does not consume the pointer, so the next task starts at next_index.
    expect(plan.plans[1]?.memberIds).toEqual(['m1', 'm2']);
  });

  it('is idempotent: a committed day never double-advances', () => {
    const ds = dataset();
    const first = planDate('2026-12-10', [task('t1'), task('t2')], ds);
    const payload = commitPayload(first.plans);
    expect(payload).toHaveLength(2);

    ds.assignments = payload.map((item, index) => ({
      id: `a${index}`,
      task_id: item.task_id,
      rotation_id: item.rotation_id,
      target_date: '2026-12-10',
      member_ids: item.member_ids,
      status: 'committed',
      note: null,
    }));

    const second = planDate('2026-12-10', [task('t1'), task('t2')], ds);
    expect(second.plans.map((row) => row.memberIds)).toEqual([['m1', 'm2'], ['m3', 'm4']]);
    expect(commitPayload(second.plans)).toEqual([]);
  });

  it('starts a subject queue from its own pointer', () => {
    const plan = planDate('2026-12-10', [task('t1', { subject_key: 'pediatrics' })], dataset());
    expect(plan.plans[0]?.rotationId).toBe('r-peds');
    expect(plan.plans[0]?.memberIds).toEqual(['m2']);
  });

  it('skips tasks that need no case prep', () => {
    const plan = planDate('2026-12-10', [task('t1', { needs_case_prep: false })], dataset());
    expect(plan.plans).toEqual([]);
  });
});

describe('planning a range', () => {
  it('carries the cursor across days so students are not repeated', () => {
    const tasks = [
      task('t1', { task_date: '2026-12-10' }),
      task('t2', { task_date: '2026-12-11' }),
      task('t3', { task_date: '2026-12-12' }),
    ];
    const days = planRange('2026-12-10', 3, tasks, dataset());
    expect(days.map((day) => day.plans[0]?.memberIds)).toEqual([
      ['m1', 'm2'],
      ['m3', 'm4'],
      ['m5', 'm1'],
    ]);
  });
});

describe('admin helpers', () => {
  it('offers the next free student as a replacement', () => {
    const ds = dataset();
    expect(replacementFor(ds, 'r-default', ['m1', 'm2'], 'm2')?.id).toBe('m3');
  });

  it('swaps two queue positions', () => {
    const rows = swapPositions(dataset(), 'r-default', 'm1', 'm3');
    expect(rows).toEqual([
      { id: 'r-default-m1', position: 3 },
      { id: 'r-default-m3', position: 1 },
    ]);
  });

  it('previews the next rounds of a queue', () => {
    const rounds = nextRounds(dataset(), 'r-default', 3);
    expect(rounds.map((round) => round.members.map((row) => row.id))).toEqual([
      ['m1', 'm2'],
      ['m3', 'm4'],
      ['m5', 'm1'],
    ]);
  });
});
