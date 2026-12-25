/**
 * The scheduled job.
 *
 *   npm run send -- --mode=evening            # tomorrow's reminder
 *   npm run send -- --mode=morning            # today's reminder
 *   npm run send -- --mode=manual --date=2026-12-10
 *   npm run send -- --mode=auto               # what the hourly cron runs
 *   npm run send -- --mode=evening --dry-run  # print only, touch nothing
 *
 * `auto` is the DST-proof entry point: GitHub fires the workflow every hour and
 * this process exits immediately unless the current Africa/Cairo hour is the
 * configured send hour (plus a short catch-up window for late cron fires).
 */

import 'dotenv/config';
import { planAlerts } from './rotation.js';
import { readFile } from 'node:fs/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import { commitRotations, createServiceClient, datasetWindow, decidePending, findPendingForDay, getPendingMessage, hasSent, listApproved, loadDataset, loadExams, loadSettings, loadTasksForDate, logSend, markPendingFailed, markPendingSent, savePendingMessage, loadAllTasks, loadAllDayOverrides } from './supabase.js';
import type { PendingMessageRow } from './approval.js';
import { canDeliver } from './approval.js';
import { buildCancellationMessage, splitMessage } from './format.js';
import { buildMessageV2 } from './format2.js';
import { commitPayload, planDate } from './rotation.js';
import { countdownsForDate, planCountdowns, sendingDates, type ExamCountdown } from './countdown.js';
import type {
  DayOverrideRow,
  ExamRow,
  PlannedAssignment,
  RotationDataset,
  RotationAssignmentRow,
  RotationMemberRow,
  RotationRow,
  SendMode,
  SendRunType,
  SettingsRow,
  TaskRow,
} from './types.js';
import { DEFAULT_SETTINGS } from './types.js';
import { addDays, cairoParts, cairoToday, isSendHourWindow, isWithinSendWindow, normalizeTime } from './time.js';
import { bareJid, connectWhatsApp, LoggedOutError } from './wa.js';

interface Options {
  mode: SendMode;
  dryRun: boolean;
  date: string | null;
  fixture: string | null;
  force: boolean;
  approve: string | null;
  reject: string | null;
}

function parseArgs(argv: string[]): Options {
  const read = (name: string): string | null => {
    const prefix = `--${name}=`;
    const found = argv.find((arg) => arg.startsWith(prefix));
    return found ? found.slice(prefix.length) : null;
  };

  const modeRaw = (read('mode') ?? 'evening').toLowerCase();
  const modes: SendMode[] = ['evening', 'morning', 'manual', 'auto'];
  if (!modes.includes(modeRaw as SendMode)) {
    throw new Error(`--mode لازم يكون واحد من: ${modes.join(', ')}`);
  }

  const date = read('date');
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('--date لازم يكون بالصيغة YYYY-MM-DD');
  }

  return {
    mode: modeRaw as SendMode,
    dryRun: argv.includes('--dry-run'),
    date,
    fixture: read('fixture'),
    force: argv.includes('--force'),
    approve: read('approve'),
    reject: read('reject'),
  };
}

interface RunTypeResolution {
  runType: SendRunType | null;
  reason: string;
}

/**
 * Which run (if any) should happen right now. Explicit evening/morning runs
 * respect the same window unless --force is passed, so a stray scheduled fire
 * can never send at the wrong hour.
 */
export function resolveRunType(
  mode: SendMode,
  settings: SettingsRow,
  now: Date,
  force: boolean,
): RunTypeResolution {
  const hour = cairoParts(now).hour;

  if (mode === 'manual') return { runType: 'manual', reason: 'manual' };

  const eveningAllowed =
    settings.evening_enabled &&
    (force || isSendHourWindow(hour, settings.send_hour_cairo, settings.send_catchup_hours));
  const morningAllowed =
    settings.morning_enabled &&
    (force || isWithinSendWindow(hour, settings.morning_send_hour, settings.send_catchup_hours));

  if (mode === 'auto') {
    if (eveningAllowed) return { runType: 'evening', reason: 'evening window' };
    if (morningAllowed) return { runType: 'morning', reason: 'morning window' };
    return {
      runType: null,
      reason: `الساعة ${hour} بتوقيت القاهرة مش ميعاد تجهيز الرسالة (اليومي ${settings.send_hour_cairo}، الصباحي ${settings.morning_send_hour}) — خروج.`,
    };
  }

  if (mode === 'evening') {
    if (!settings.evening_enabled) return { runType: null, reason: 'تذكير المساء مقفول من الإعدادات.' };
    if (!eveningAllowed) {
      return {
        runType: null,
        reason: `الساعة ${hour} بره نافذة التجهيز اليومي (${settings.send_hour_cairo} +${settings.send_catchup_hours}س). استخدم --force للتجربة.`,
      };
    }
    return { runType: 'evening', reason: 'evening window' };
  }

  if (!settings.morning_enabled) return { runType: null, reason: 'تذكير الصباح مقفول من الإعدادات.' };
  if (!morningAllowed) {
    return {
      runType: null,
      reason: `الساعة ${hour} بره نافذة الإرسال الصباحي (${settings.morning_send_hour} +${settings.send_catchup_hours}س). استخدم --force للتجربة.`,
    };
  }
  return { runType: 'morning', reason: 'morning window' };
}

function defaultTargetDate(runType: SendRunType, today: string): string {
  return runType === 'evening' ? addDays(today, 1) : today;
}

interface MessageBundle {
  text: string;
  mentions: string[];
  parts: string[];
  cancelled: boolean;
}

function buildBundle(input: {
  runType: SendRunType;
  targetDate: string;
  todayDate: string;
  tasks: TaskRow[];
  plans: ReturnType<typeof planDate>;
  alerts: PlannedAssignment[];
  exams: ExamRow[];
  settings: SettingsRow;
  override: DayOverrideRow | undefined;
  countdowns: ExamCountdown[];
}): MessageBundle {
  if (input.override?.is_cancelled) {
    const notice = buildCancellationMessage({
      targetDate: input.targetDate,
      settings: input.settings,
      reason: input.override.reason,
    });
    return { ...notice, parts: splitMessage(notice.text), cancelled: true };
  }
  const message = buildMessageV2({
    mode: input.runType,
    targetDate: input.targetDate,
    todayDate: input.todayDate,
    tasks: input.tasks,
    plans: input.plans.plans,
    exams: input.exams,
    settings: input.settings,
    alerts: input.alerts,
    countdowns: input.countdowns,
  });
  return { ...message, parts: splitMessage(message.text), cancelled: false };
}

function printDryRun(bundle: MessageBundle, plans: ReturnType<typeof planDate>): void {
  console.log('');
  console.log('════════ DRY RUN — الرسالة ════════');
  console.log(bundle.text);
  console.log('═══════════════════════════════════');
  console.log('');
  console.log('mentions: ' + JSON.stringify(bundle.mentions));
  console.log('عدد الرسائل: ' + bundle.parts.length + ' (الحد 3000 حرف)');
  console.log('');
  console.log('─── الدور (preview، مش هيتثبت) ───');
  if (plans.cancelled) {
    console.log(`اليوم ملغي: ${plans.cancelReason ?? 'بدون سبب'}`);
  }
  if (plans.plans.length === 0 && !plans.cancelled) {
    console.log('مفيش حالات محتاجة تحضير.');
  }
  for (const plan of plans.plans) {
    const names = plan.members.map((member) => member.name).join(' + ');
    console.log(
      `• ${plan.taskTitle}: ${names} [${plan.status}/${plan.source}] (${plan.rotationName}, من ${plan.startIndex})`,
    );
  }
  console.log('');
}

interface Deliverable {
  text: string;
  parts: string[];
  mentions: string[];
}

async function sendToGroup(
  client: SupabaseClient,
  settings: SettingsRow,
  bundle: Deliverable,
): Promise<void> {
  const groupJid = settings.group_jid?.trim();
  if (!groupJid) {
    throw new Error('مفيش group_jid في الإعدادات. شغّل npm run groups وحط الـ JID من صفحة الإعدادات.');
  }

  const session = await connectWhatsApp(client);
  try {
    const meta = await session.sock.groupMetadata(groupJid);
    // Groups that moved to LID addressing list participants by LID, not by phone
    // JID, so match the bot against both its own JID and its LID.
    const selfIds = new Set(
      [session.sock.user?.id, (session.sock.user as { lid?: string } | undefined)?.lid]
        .map((jid) => bareJid(jid))
        .filter((jid) => jid.length > 0),
    );
    const isMember = (meta.participants ?? []).some((participant) => {
      const p = participant as unknown as { id?: string; phoneNumber?: string; lid?: string };
      return [p.id, p.phoneNumber, p.lid]
        .map((jid) => bareJid(jid))
        .some((jid) => jid.length > 0 && selfIds.has(jid));
    });
    if (!isMember) {
      throw new Error('رقم البوت مش عضو في الجروب ده. ضيفه الأول وبعدين جرّب تاني.');
    }

    for (const [index, part] of bundle.parts.entries()) {
      const sent = await session.sock.sendMessage(groupJid, {
        text: part,
        ...(index === 0 && bundle.mentions.length > 0 ? { mentions: bundle.mentions } : {}),
      });
      console.log(`📤 اتبعتت رسالة ${index + 1}/${bundle.parts.length} (id: ${sent?.key?.id ?? '—'})`);
    }
  } finally {
    await session.close();
  }
}

/**
 * Countdown rows for the message composed today. Each milestone slides to the
 * nearest day that carries a message, and the block prints the true remaining
 * days on that day.
 */
async function countdownsForToday(
  client: SupabaseClient,
  exams: ExamRow[],
  todayDate: string,
): Promise<ExamCountdown[]> {
  if (exams.length === 0) return [];
  const [allTasks, overrides] = await Promise.all([loadAllTasks(client), loadAllDayOverrides(client)]);
  const lastExam = exams.map((exam) => exam.exam_date).sort().pop() ?? addDays(todayDate, 120);
  const dates: string[] = [];
  for (let date = todayDate; date <= lastExam; date = addDays(date, 1)) dates.push(date);
  const plan = planCountdowns(exams, sendingDates(allTasks, overrides, dates));
  return countdownsForDate(plan, todayDate);
}

async function runWithSupabase(options: Options): Promise<number> {
  const client = createServiceClient();
  const settings = await loadSettings(client);

  // Approved messages go out first, whatever the hour: a human already said yes.
  if (!options.dryRun) await drainApproved(client, settings);

  const todayDate = cairoToday();
  const resolution = resolveRunType(options.mode, settings, new Date(), options.force);

  if (!resolution.runType) {
    console.log(`⏭️ ${resolution.reason}`);
    return 0;
  }

  const runType = resolution.runType;
  const targetDate = options.date ?? defaultTargetDate(runType, todayDate);

  if (runType !== 'manual' && (await hasSent(client, runType, targetDate))) {
    console.log(`✅ في تذكير ${runType} اتبعت خلاص لـ ${targetDate} — مش هبعت تاني.`);
    return 0;
  }

  // One decision per run type and day: a draft that was rejected or already
  // sent is not composed again when a later tick falls inside the window.
  if (runType !== 'manual') {
    const decided = await findPendingForDay(client, runType, targetDate);
    if (decided) {
      console.log(
        `📄 فيه قرار متسجل على رسالة ${runType} لـ ${targetDate} (${decided.status}) — مش هجهز نسخة تانية.`,
      );
      return 0;
    }
  }

  const window = datasetWindow(targetDate);
  const dataset = await loadDataset(client, window.from, window.to);
  const override = dataset.dayOverrides.find((row) => row.override_date === targetDate);

  if (override?.is_cancelled && !override.send_cancellation_notice) {
    console.log(`⏭️ ${targetDate} يوم ملغي (${override.reason ?? 'بدون سبب'}) — مش هيتبعت حاجة.`);
    await logSend(client, {
      runType,
      targetDate,
      status: 'skipped',
      error: 'Cancelled day',
    });
    return 0;
  }

  const tasks = await loadTasksForDate(client, targetDate);
  const exams = await loadExams(client);
  const plans = planDate(targetDate, tasks, dataset);
  // The countdown is a milestone notice that snaps to the nearest day that
  // actually sends a message, so it needs the whole schedule, not one day.
  const countdowns = await countdownsForToday(client, exams, todayDate);

  if (!override?.is_cancelled && tasks.length === 0 && !settings.send_empty_day) {
    console.log(`⏭️ مفيش مهام على ${targetDate} و send_empty_day مقفول — مش هيتبعت حاجة.`);
    await logSend(client, {
      runType,
      targetDate,
      status: 'skipped',
      error: 'No tasks',
    });
    return 0;
  }

  // The evening message also carries tomorrow's medicine round as an alert:
  // names only, never committed here. The alert looks one day further than the
  // message does, so it needs that day's tasks loaded too — passing only the
  // message's own day silently produced no alert at all.
  const alertTasks =
    runType === 'evening' ? [...tasks, ...(await loadTasksForDate(client, addDays(targetDate, 1)))] : tasks;
  const alerts = runType === 'evening' ? planAlerts(targetDate, alertTasks, dataset) : [];

  const bundle = buildBundle({
    runType,
    targetDate,
    todayDate,
    tasks,
    plans,
    alerts,
    exams,
    settings,
    override,
    countdowns,
  });

  if (options.dryRun) {
    printDryRun(bundle, plans);
    return 0;
  }

  const stored = await savePendingMessage(client, {
    runType,
    targetDate,
    messageText: bundle.text,
    parts: bundle.parts,
    mentions: bundle.mentions,
    commitPayload:
      !bundle.cancelled && runType !== 'morning' ? commitPayload(plans.plans) : [],
  });

  if (stored.created) {
    console.log(`📝 الرسالة اتخزنت للموافقة (id: ${stored.id}) — مفيش حاجة هتتبعت غير لما توافق عليها.`);
  } else {
    console.log(`⏳ فيه رسالة مستنية الموافقة لنفس اليوم بالفعل (id: ${stored.id}).`);
  }
  return 0;
}

/** Sends one approved row and records the outcome. Used by the drain and by --approve. */
async function deliverPending(
  client: SupabaseClient,
  settings: SettingsRow,
  row: PendingMessageRow,
): Promise<boolean> {
  if (!canDeliver(row.status)) {
    console.log(`⏭️ الرسالة ${row.id} حالتها "${row.status}" — مش هتتبعت.`);
    return false;
  }
  try {
    await sendToGroup(client, settings, {
      text: row.message_text,
      parts: row.parts,
      mentions: row.mentions,
    });
    const payload = (row.commit_payload ?? []) as Parameters<typeof commitRotations>[2];
    if (row.run_type !== 'morning' && payload.length > 0) {
      await commitRotations(client, row.target_date, payload);
    }
    await markPendingSent(client, row.id);
    await logSend(client, {
      runType: row.run_type,
      targetDate: row.target_date,
      status: 'sent',
      messageText: row.message_text,
    });
    console.log(`✅ اتبعتت الرسالة المعتمدة ${row.id} لـ ${row.target_date}.`);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markPendingFailed(client, row.id, message);
    await logSend(client, {
      runType: row.run_type,
      targetDate: row.target_date,
      status: 'failed',
      error: message,
    });
    console.error(`❌ فشل إرسال الرسالة المعتمدة ${row.id}: ${message}`);
    return false;
  }
}

/** Delivers every approved row. Runs on each workflow tick, before composing. */
async function drainApproved(client: SupabaseClient, settings: SettingsRow): Promise<void> {
  const rows = await listApproved(client);
  if (rows.length === 0) return;
  console.log(`📬 فيه ${rows.length} رسالة معتمدة مستنية الإرسال.`);
  for (const row of rows) {
    await deliverPending(client, settings, row);
  }
}

async function runApprove(id: string): Promise<number> {
  const client = createServiceClient();
  const settings = await loadSettings(client);
  const row = await getPendingMessage(client, id);
  if (!row) throw new Error(`مفيش رسالة بالمعرّف ${id}.`);
  if (row.status === 'sent') {
    console.log('✅ الرسالة دي اتبعتت خلاص.');
    return 0;
  }
  if (row.status === 'rejected') throw new Error('الرسالة دي مرفوضة، مينفعش تتبعت.');
  if (row.status === 'pending') await decidePending(client, id, 'approved');
  const ok = await deliverPending(client, settings, { ...row, status: 'approved' });
  return ok ? 0 : 1;
}

async function runReject(id: string): Promise<number> {
  const client = createServiceClient();
  const row = await getPendingMessage(client, id);
  if (!row) throw new Error(`مفيش رسالة بالمعرّف ${id}.`);
  if (row.status === 'sent') throw new Error('الرسالة دي اتبعتت خلاص، مينفعش تترفض.');
  await decidePending(client, id, 'rejected');
  console.log(`🚫 اتسجل رفض الرسالة ${id}. مفيش حاجة هتتبعت.`);
  return 0;
}

interface Fixture {
  settings?: Partial<SettingsRow>;
  members: RotationDataset['members'];
  rotations: RotationRow[];
  rotation_members: RotationMemberRow[];
  rotation_assignments?: RotationAssignmentRow[];
  day_overrides?: DayOverrideRow[];
  tasks: TaskRow[];
  exams: ExamRow[];
}

async function runWithFixture(options: Options): Promise<number> {
  if (!options.dryRun) {
    throw new Error('--fixture بيشتغل مع --dry-run بس. الإرسال الحقيقي لازم يكون من Supabase.');
  }
  const path = options.fixture as string;
  const raw = await readFile(path, 'utf8');
  const fixture = JSON.parse(raw) as Fixture;

  const settings: SettingsRow = { ...DEFAULT_SETTINGS, ...(fixture.settings ?? {}) };
  const todayDate = options.date ?? cairoToday();
  const runType: SendRunType = options.mode === 'auto' ? 'evening' : options.mode;
  const targetDate = options.date ?? defaultTargetDate(runType, todayDate);
  // With --date the run is a rehearsal for that day, so countdowns and the
  // "بكرة / النهاردة" wording stay anchored to it.
  const referenceDate = options.date
    ? runType === 'evening'
      ? addDays(targetDate, -1)
      : targetDate
    : todayDate;

  const dataset: RotationDataset = {
    members: fixture.members,
    rotations: fixture.rotations,
    rotationMembers: fixture.rotation_members,
    assignments: fixture.rotation_assignments ?? [],
    dayOverrides: fixture.day_overrides ?? [],
  };

  const tasks = fixture.tasks
    .filter((task) => task.task_date === targetDate)
    .map((task) => ({ ...task, start_time: normalizeTime(task.start_time), end_time: normalizeTime(task.end_time) }));
  const override = dataset.dayOverrides.find((row) => row.override_date === targetDate);
  const plans = planDate(targetDate, fixture.tasks, dataset);
  const alerts = runType === 'evening' ? planAlerts(targetDate, fixture.tasks, dataset) : [];
  const fixtureDates: string[] = [];
  const lastFixtureExam = fixture.exams.map((exam) => exam.exam_date).sort().pop() ?? addDays(referenceDate, 120);
  for (let date = referenceDate; date <= lastFixtureExam; date = addDays(date, 1)) fixtureDates.push(date);
  const countdowns = countdownsForDate(
    planCountdowns(fixture.exams, sendingDates(fixture.tasks, dataset.dayOverrides, fixtureDates)),
    referenceDate,
  );

  const bundle = buildBundle({
    runType,
    targetDate,
    todayDate: referenceDate,
    tasks,
    alerts,
    plans,
    exams: fixture.exams,
    settings,
    override,
    countdowns,
  });

  console.log(`📄 fixture: ${path}`);
  printDryRun(bundle, plans);
  return 0;
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2));
  if (options.approve) return runApprove(options.approve);
  if (options.reject) return runReject(options.reject);
  return options.fixture ? runWithFixture(options) : runWithSupabase(options);
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    if (error instanceof LoggedOutError) {
      console.error(`❌ ${error.message}`);
    } else {
      console.error('❌ فشل الإرسال:', error instanceof Error ? error.message : error);
    }
    process.exit(1);
  });
