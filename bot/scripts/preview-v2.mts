import { readFileSync } from 'node:fs';
import { buildMessageV2 } from '../src/format2.js';
import { planAlerts, planDate } from '../src/rotation.js';
import { expandTasksForDate, sortTasksForDisplay } from '../src/tasks.js';

const read = (n: string) => JSON.parse(readFileSync(`/tmp/live4/${n}.json`, 'utf8'));
const settings = read('settings')[0];
const tasks = read('tasks');
const exams = read('exams');
const dataset = {
  members: read('members'),
  rotations: read('rotations'),
  rotationMembers: read('rotation_members'),
  assignments: read('rotation_assignments'),
  dayOverrides: read('day_overrides'),
  medicineRotation: JSON.parse(readFileSync(new URL('../data/medicine_rotation.json', import.meta.url), 'utf8')),
};

for (const date of process.argv.slice(2)) {
  const plan = planDate(date, tasks, dataset);
  const dayTasks = sortTasksForDisplay(expandTasksForDate(tasks, date));
  const message = buildMessageV2({
    mode: 'evening', targetDate: date, todayDate: '2026-12-22', tasks: dayTasks,
    plans: plan.plans, exams, settings, alerts: planAlerts(date, tasks, dataset),
  });
  console.log(`\n########## PREVIEW ${date} — مش مسودة ومش هيتبعت ##########`);
  console.log(message.text);
  console.log('########## mentions:', JSON.stringify(message.mentions), '| chars:', message.text.length);
}
