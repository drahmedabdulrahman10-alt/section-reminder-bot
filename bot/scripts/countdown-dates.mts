/**
 * What the countdown will actually say, from the live schedule.
 *   npx tsx scripts/countdown-dates.mts
 */
import { createServiceClient, loadAllTasks, loadAllDayOverrides, loadExams, loadSettings, loadDataset } from '../src/supabase.js';
import { addDays } from '../src/time.js';
import { planCountdowns, sendingDates, countdownsForDate } from '../src/countdown.js';
import { buildMessageV2 } from '../src/format2.js';
import { planDate } from '../src/rotation.js';
import { expandTasksForDate } from '../src/tasks.js';

const client = createServiceClient();
const settings = await loadSettings(client);
const exams = await loadExams(client);
const tasks = await loadAllTasks(client);
const overrides = await loadAllDayOverrides(client);
const today = new Date().toISOString().slice(0, 10);
const last = exams.map((exam) => exam.exam_date).sort().pop() ?? addDays(today, 120);
const dates: string[] = [];
for (let date = today; date <= last; date = addDays(date, 1)) dates.push(date);

const plan = planCountdowns(exams, sendingDates(tasks, overrides, dates));
const ar = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const wd = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return ar[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!;
};

console.log(`plan entries: ${plan.length}`);
for (const entry of plan) {
  const target = addDays(entry.sendDate, 1);
  const targetTasks = expandTasksForDate(tasks, target);
  const dataset = await loadDataset(client, entry.sendDate, target);
  const plans = planDate(target, targetTasks, dataset);
  const message = buildMessageV2({
    mode: 'evening',
    targetDate: target,
    todayDate: entry.sendDate,
    tasks: targetTasks,
    plans: plans.plans,
    exams,
    settings,
    countdowns: countdownsForDate(plan, entry.sendDate),
  });
  const block = message.text.split('\n\n').find((part) => part.includes('العد التنازلي')) ?? '(مفيش بلوك)';
  console.log(
    `${entry.exam.title} | milestone ${entry.milestone} → رسالة ${entry.sendDate} (${wd(entry.sendDate)}) عن ${target} (${wd(target)}) | مهام=${targetTasks.length} | أيام=${entry.daysLeft} | ${JSON.stringify(block)}`,
  );
}
