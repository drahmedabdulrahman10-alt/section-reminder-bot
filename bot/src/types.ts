/**
 * Shared domain types. This module is imported by both the bot and the web
 * dashboard, so it must stay free of Node-only imports.
 */

export type TaskCategory =
  | 'clinical_round'
  | 'lecture'
  | 'practical'
  | 'assignment'
  | 'exam'
  | 'bring_item'
  | 'other';

export type AssignmentStatus = 'scheduled' | 'overridden' | 'committed' | 'skipped';

export type SendRunType = 'evening' | 'morning' | 'manual';

/** `auto` is what the hourly GitHub Actions cron uses: send.ts picks the run
 *  type whose Cairo send hour matches the current hour. */
export type SendMode = SendRunType | 'auto';

export type SendStatus = 'sent' | 'skipped' | 'failed';

export interface MemberRow {
  id: string;
  name: string;
  phone: string | null;
  nickname: string | null;
  list_order: number;
  active: boolean;
}

export interface TaskRow {
  id: string;
  task_date: string;
  title: string;
  subject_key: string | null;
  category: TaskCategory;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  details: string | null;
  needs_case_prep: boolean;
  rotation_id: string | null;
  recurring_weekday: number | null;
  recurring_until: string | null;
}

export interface RotationRow {
  id: string;
  name: string;
  subject_key: string | null;
  students_per_slot: number;
  next_index: number;
  active: boolean;
}

export interface RotationMemberRow {
  id: string;
  rotation_id: string;
  member_id: string;
  position: number;
  active: boolean;
}

export interface RotationAssignmentRow {
  id: string;
  task_id: string;
  rotation_id: string;
  target_date: string;
  member_ids: string[];
  status: AssignmentStatus;
  note: string | null;
}

export interface ExamRow {
  id: string;
  title: string;
  exam_date: string;
  show_in_reminder: boolean;
  sort_order: number;
}

export interface DayOverrideRow {
  override_date: string;
  is_cancelled: boolean;
  reason: string | null;
  send_cancellation_notice: boolean;
}

export interface SettingsRow {
  group_jid: string | null;
  group_name: string | null;
  section_label: string | null;
  evening_enabled: boolean;
  morning_enabled: boolean;
  /** Cairo wall-clock hour (0-23) at which the evening reminder goes out. */
  evening_send_hour: number;
  /** Cairo wall-clock hour (0-23) at which the morning reminder goes out. */
  morning_send_hour: number;
  /**
   * Cairo wall-clock hour (0-23) the scheduled run composes the daily draft at.
   * Set from the dashboard. With the approval gate this gates composing the
   * draft, never the group send.
   */
  send_hour_cairo: number;
  /** How many hours after the send hour a late cron fire is still allowed. */
  send_catchup_hours: number;
  header_text: string;
  footer_text: string;
  send_empty_day: boolean;
  show_exam_countdowns: boolean;
  public_view_enabled: boolean;
}

export interface MedicineWeekGroup {
  positions: number[];
  names: string[];
}

/** One Wednesday of the medicine sheet, with its four fixed students. */
export interface MedicineWeek {
  week: number;
  prep_date: string;
  discussion_date: string;
  medicine_a_alef?: MedicineWeekGroup;
  medicine_a_baa?: MedicineWeekGroup;
  /** Any other subject that ships its own week list, e.g. psychiatry. */
  [groupKey: string]: number | string | MedicineWeekGroup | undefined;
}

/**
 * The week-by-week medicine assignment sheet. When it names students for a
 * date, the sheet wins over the rotating pointer for that week.
 */
export interface MedicineRotationTable {
  groups: Record<string, { label: string; queue?: string[] }>;
  weeks: MedicineWeek[];
}

/** A sheet week for any subject: the groups are keyed by subject_key. */
export type RotationSheetWeek = MedicineWeek;

/** Everything the pure rotation engine needs, loaded once per run. */
export interface RotationDataset {
  members: MemberRow[];
  rotations: RotationRow[];
  rotationMembers: RotationMemberRow[];
  assignments: RotationAssignmentRow[];
  dayOverrides: DayOverrideRow[];
  medicineRotation?: MedicineRotationTable;
  /** The psychiatry sheet: eight fixed Tuesdays, single pass, no wrap. */
  psychiatryRotation?: MedicineRotationTable;
}

export interface PlannedMember {
  id: string;
  name: string;
  phone: string | null;
}

export interface PlannedAssignment {
  taskId: string;
  taskTitle: string;
  subjectKey: string | null;
  rotationId: string;
  rotationName: string;
  memberIds: string[];
  members: PlannedMember[];
  status: AssignmentStatus;
  /** `existing` rows came from rotation_assignments and are never re-planned. */
  source: 'existing' | 'preview' | 'sheet';
  /** Index in the rotation queue the first pick started at (for debugging). */
  startIndex: number;
  /**
   * Short label of the parallel group this pick belongs to, taken from the
   * rotation name after its dash, e.g. "مجموعة (A) أ". Null for single queues.
   */
  groupLabel: string | null;
  /**
   * An alert row: it repeats a pick that a later message will own, so it must
   * never be committed to the rotation pointer.
   */
  previewOnly: boolean;
  /** Pointer value the sheet implies after this week, when the sheet named it. */
  explicitIndex: number | null;
}

export interface PlanDay {
  date: string;
  cancelled: boolean;
  cancelReason: string | null;
  plans: PlannedAssignment[];
}

export interface CommitItem {
  task_id: string;
  rotation_id: string;
  member_ids: string[];
  /** Set when the sheet named this week: the pointer must land exactly here. */
  next_index?: number;
}

export const DEFAULT_SETTINGS: SettingsRow = {
  group_jid: null,
  group_name: null,
  section_label: null,
  evening_enabled: true,
  morning_enabled: false,
  evening_send_hour: 21,
  morning_send_hour: 6,
  send_hour_cairo: 14,
  send_catchup_hours: 2,
  header_text: 'السلام عليكم ورحمة الله وبركاته 👋',
  footer_text: 'اللي عليه تحضير حالة يرد بـ 👍',
  send_empty_day: false,
  show_exam_countdowns: true,
  public_view_enabled: true,
};
