import { describe, expect, it } from 'vitest';
import { MEDICINE_ALERT_HEADER } from '../format.js';
import { buildMessageV2 } from '../format2.js';
import { commitPayload, planAlerts, planDate } from '../rotation.js';
import type {
  MemberRow,
  RotationDataset,
  RotationRow,
  TaskRow,
} from '../types.js';
import { DEFAULT_SETTINGS } from '../types.js';

function member(id: string, name: string, phone: string | null = null): MemberRow {
  return { id, name, phone, nickname: null, list_order: 0, active: true };
}

const MEMBERS: MemberRow[] = [
  member('m1', 'ابراهيم عادل ابراهيم عبد اللطيف', '01000000001'),
  member('m2', 'ابراهيم محمد سيد درويش', '01140052905'),
  member('m3', 'محمد احمد محمد احمد عبدالرحمن'),
  member('m4', 'احمد اسامه عبدالله محمد حسن', '20100000004'),
  member('m5', 'احمد مصطفى غندور توفيق', '01000000005'),
  member('m6', 'احمد مصطفى فرغلى حميد', '01000000006'),
  member('m7', 'احمد هانى بدوى البدراوى عباس', '01000000007'),
  member('m8', 'اسراء احمد عبد الرشيد محمد', '01000000008'),
];

const ROTATIONS: RotationRow[] = [
  {
    id: 'r-alef',
    name: 'تحضير حالة الباطنة — مجموعة (A) أ',
    subject_key: 'medicine_a_alef',
    students_per_slot: 2,
    next_index: 0,
    active: true,
  },
  {
    id: 'r-baa',
    name: 'تحضير حالة الباطنة — مجموعة (A) ب',
    subject_key: 'medicine_a_baa',
    students_per_slot: 2,
    next_index: 0,
    active: true,
  },
];

const ROTATION_MEMBERS = [
  { id: 'rm1', rotation_id: 'r-alef', member_id: 'm1', position: 1, active: true },
  { id: 'rm2', rotation_id: 'r-alef', member_id: 'm2', position: 2, active: true },
  { id: 'rm3', rotation_id: 'r-alef', member_id: 'm3', position: 3, active: true },
  { id: 'rm4', rotation_id: 'r-alef', member_id: 'm4', position: 4, active: true },
  { id: 'rm5', rotation_id: 'r-baa', member_id: 'm5', position: 1, active: true },
  { id: 'rm6', rotation_id: 'r-baa', member_id: 'm6', position: 2, active: true },
  { id: 'rm7', rotation_id: 'r-baa', member_id: 'm7', position: 3, active: true },
  { id: 'rm8', rotation_id: 'r-baa', member_id: 'm8', position: 4, active: true },
];

function task(overrides: Partial<TaskRow> = {}): TaskRow {
  return {
    id: 't-med',
    task_date: '2026-12-16',
    title: 'الباطنة',
    subject_key: 'medicine',
    category: 'clinical_round',
    start_time: '08:00',
    end_time: '12:00',
    location: 'مستشفى الباطنة',
    details: null,
    needs_case_prep: true,
    rotation_id: null,
    recurring_weekday: null,
    recurring_until: null,
    ...overrides,
  };
}

function dataset(overrides: Partial<RotationDataset> = {}): RotationDataset {
  return {
    members: MEMBERS,
    rotations: ROTATIONS,
    rotationMembers: ROTATION_MEMBERS,
    assignments: [],
    dayOverrides: [],
    medicineRotation: {
      groups: {
        medicine_a_alef: { label: 'مجموعة (A) أ', queue: MEMBERS.slice(0, 4).map((m) => m.name) },
        medicine_a_baa: { label: 'مجموعة (A) ب', queue: MEMBERS.slice(4).map((m) => m.name) },
      },
      weeks: [
        {
          week: 3,
          prep_date: '2026-12-15',
          discussion_date: '2026-12-16',
          medicine_a_alef: { positions: [3, 4], names: ['محمد احمد محمد احمد عبدالرحمن', 'احمد اسامه عبدالله محمد حسن'] },
          medicine_a_baa: { positions: [3, 4], names: ['احمد هانى بدوى البدراوى عباس', 'اسراء احمد عبد الرشيد محمد'] },
        },
      ],
    },
    ...overrides,
  };
}

const TASKS = [task()];

describe('medicine round on a Wednesday', () => {
  it('draws two students from each parallel queue and groups them', () => {
    const plan = planDate('2026-12-16', TASKS, dataset({ medicineRotation: undefined }));
    expect(plan.plans).toHaveLength(2);
    expect(plan.plans.map((row) => row.rotationId).sort()).toEqual(['r-alef', 'r-baa']);
    expect(plan.plans.every((row) => row.members.length === 2)).toBe(true);
    expect(plan.plans.map((row) => row.groupLabel).sort()).toEqual(['مجموعة (A) أ', 'مجموعة (A) ب']);
  });

  it('commits both queues exactly once, two students each', () => {
    const plan = planDate('2026-12-16', TASKS, dataset({ medicineRotation: undefined }));
    const payload = commitPayload(plan.plans);
    expect(payload).toHaveLength(2);
    expect(payload.map((item) => item.member_ids.length)).toEqual([2, 2]);
    expect(new Set(payload.map((item) => item.rotation_id)).size).toBe(2);
  });

  it('lets the sheet decide the week and records the pointer it implies', () => {
    const plan = planDate('2026-12-16', TASKS, dataset());
    const alef = plan.plans.find((row) => row.rotationId === 'r-alef');
    expect(alef?.members.map((row) => row.name)).toEqual([
      'محمد احمد محمد احمد عبدالرحمن',
      'احمد اسامه عبدالله محمد حسن',
    ]);
    const payload = commitPayload(plan.plans);
    expect(payload.every((item) => item.next_index === 4)).toBe(true);
  });
});

describe('an incomplete roster', () => {
  it('skips the group instead of committing a partial week', () => {
    const data = dataset();
    data.members = MEMBERS.filter((row) => row.name !== 'اسراء احمد عبد الرشيد محمد');
    const plan = planDate('2026-12-16', TASKS, data);
    expect(plan.plans.map((row) => row.rotationId)).toEqual(['r-alef']);
    const payload = commitPayload(plan.plans);
    expect(payload).toHaveLength(1);
    expect(payload[0].rotation_id).toBe('r-alef');
  });
});

describe('the Tuesday alert', () => {
  it('names the same four students as the Wednesday message, without committing', () => {
    const data = dataset();
    const alerts = planAlerts('2026-12-15', TASKS, data);
    const wednesday = planDate('2026-12-16', TASKS, data);

    expect(alerts).toHaveLength(2);
    expect(alerts.flatMap((row) => row.members.map((member) => member.name)).sort()).toEqual(
      wednesday.plans.flatMap((row) => row.members.map((member) => member.name)).sort(),
    );
    expect(alerts.every((row) => row.previewOnly)).toBe(true);
    expect(commitPayload(alerts)).toEqual([]);
  });

  it('repeats the next week instead of the current one', () => {
    const data = dataset({ medicineRotation: undefined });
    const alerts = planAlerts('2026-12-15', TASKS, data);
    expect(alerts.flatMap((row) => row.members.map((member) => member.id)).sort()).toEqual([
      'm1',
      'm2',
      'm5',
      'm6',
    ]);
  });

  it('stays silent when the next day has no medicine round', () => {
    expect(planAlerts('2026-12-17', TASKS, dataset())).toEqual([]);
  });

  it('stays silent when the next day is cancelled', () => {
    const data = dataset({
      dayOverrides: [
        { override_date: '2026-12-16', is_cancelled: true, reason: null, send_cancellation_notice: false },
      ],
    });
    expect(planAlerts('2026-12-15', TASKS, data)).toEqual([]);
  });
});

describe('no double advance', () => {
  it('keeps the alert out of the payload and the Wednesday commit single', () => {
    const data = dataset();
    const alertPayload = commitPayload(planAlerts('2026-12-15', TASKS, data));
    const wednesdayPayload = commitPayload(planDate('2026-12-16', TASKS, data).plans);

    expect(alertPayload).toEqual([]);
    expect(wednesdayPayload).toHaveLength(2);
    const rotations = wednesdayPayload.map((item) => item.rotation_id);
    expect(rotations.filter((id) => id === 'r-alef')).toHaveLength(1);
    expect(rotations.filter((id) => id === 'r-baa')).toHaveLength(1);
  });

  it('plans the same week twice without inventing a second payload', () => {
    const data = dataset();
    const first = commitPayload(planDate('2026-12-16', TASKS, data).plans);
    const second = commitPayload(planDate('2026-12-16', TASKS, data).plans);
    expect(second).toEqual(first);
  });

  it('never commits a cancelled day', () => {
    const data = dataset({
      dayOverrides: [
        { override_date: '2026-12-16', is_cancelled: true, reason: 'إجازة', send_cancellation_notice: true },
      ],
    });
    const plan = planDate('2026-12-16', TASKS, data);
    expect(plan.cancelled).toBe(true);
    expect(plan.plans).toEqual([]);
    expect(commitPayload(plan.plans)).toEqual([]);
  });
});

describe('message rendering', () => {
  const base = {
    mode: 'evening' as const,
    todayDate: '2026-12-15',
    exams: [],
    settings: DEFAULT_SETTINGS,
  };

  it('groups the medicine prep under both group labels', () => {
    const data = dataset();
    const plan = planDate('2026-12-16', TASKS, data);
    const message = buildMessageV2({
      ...base,
      targetDate: '2026-12-16',
      tasks: TASKS,
      plans: plan.plans,
    });
    expect(message.text).toContain('*📋 اللي عليهم تحضير حالة الباطنة بكرة*');
    expect(message.text).toContain('*مجموعة (A) أ:*');
    expect(message.text).toContain('*مجموعة (A) ب:*');
    expect(message.mentions).toContain('20100000004@s.whatsapp.net');
  });

  it('renders the alert with his exact header', () => {
    const data = dataset();
    const message = buildMessageV2({
      ...base,
      targetDate: '2026-12-15',
      tasks: TASKS,
      plans: [],
      alerts: planAlerts('2026-12-15', TASKS, data),
    });
    expect(message.text).toContain(MEDICINE_ALERT_HEADER);
    expect(message.text).toContain('*مجموعة (A) أ:*');
    expect(message.mentions.length).toBeGreaterThan(0);
  });
});

describe('a second parallel queue on the same task', () => {
  it('carries its own next_index so the pointer moves even when the row collides', () => {
    const data = dataset();
    const plan = planDate('2026-12-16', TASKS, data);
    const payload = commitPayload(plan.plans);
    expect(payload.length).toBe(2);
    const rotations = new Set(payload.map((item) => item.rotation_id));
    expect(rotations.size).toBe(2);
    for (const item of payload) {
      expect(typeof item.next_index).toBe('number');
    }
  });
});

describe('the Tuesday alert needs two days of tasks', () => {
  it('finds the Wednesday round only when that day is in the task list', () => {
    const data = dataset();
    const messageDay = TASKS.filter((task) => task.task_date === '2026-12-15');
    // The message day alone cannot produce the alert: the round it previews is
    // the next day's, so the caller has to load both days.
    expect(planAlerts('2026-12-15', messageDay, data)).toEqual([]);
    const withNextDay = TASKS.filter((task) => task.task_date === '2026-12-15' || task.task_date === '2026-12-16');
    const alerts = planAlerts('2026-12-15', withNextDay, data);
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.every((alert) => alert.previewOnly)).toBe(true);
  });
});
