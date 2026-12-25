import { createServiceClient, loadDataset } from '../src/supabase.js';
import { expandTasksForDate } from '../src/tasks.js';
import { addDays } from '../src/time.js';
import { upcomingExams } from '../src/countdown.js';
import { buildMessageV2 } from '../src/format2.js';
import { planDate } from '../src/rotation.js';
import type { SettingsRow, TaskRow, ExamRow } from '../src/types.js';

const client = createServiceClient();
const { data: tasks } = await client.from('tasks').select('*');
const { data: exams } = await client.from('exams').select('*');
const { data: settingsRows } = await client.from('settings').select('*');
const settings = settingsRows![0] as SettingsRow;
const dataset = await loadDataset(client, '2027-01-01', '2027-09-01');

const ar = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const wd = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return ar[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!;
};
const minus = (date: string, days: number) => {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - days);
  return dt.toISOString().slice(0, 10);
};

for (const exam of (exams ?? []) as ExamRow[]) {
  console.log(`\n=== ${exam.title} — ${exam.exam_date} ===`);
  for (const milestone of [50, 30, 20]) {
    const sendDay = minus(exam.exam_date, milestone);
    const target = addDays(sendDay, 1);
    const targetTasks = expandTasksForDate((tasks ?? []) as TaskRow[], target);
    const override = dataset.dayOverrides.find((row) => row.override_date === target);
    const gate = upcomingExams((exams ?? []) as ExamRow[], sendDay);
    const sends = targetTasks.length > 0 && !override?.is_cancelled;
    console.log(
      `${milestone} يوم → الرسالة بتتبعت ${sendDay} (${wd(sendDay)}) عن يوم ${target} (${wd(target)}) | مهام=${targetTasks.length} | هيتبعت=${sends ? 'أيوه' : 'لأ'} | البوابة=${gate.map((g) => g.label).join(',') || 'مقفولة'}`,
    );
    if (sends) {
      const plans = planDate(target, (tasks ?? []) as TaskRow[], dataset);
      const message = buildMessageV2({
        mode: 'evening',
        targetDate: target,
        todayDate: sendDay,
        tasks: targetTasks,
        plans: plans.plans,
        exams: (exams ?? []) as ExamRow[],
        settings,
      });
      const block = message.text.split('\n\n').find((part) => part.includes('العد التنازلي'));
      console.log('   ↳ البلوك:', JSON.stringify(block));
    }
  }
}
