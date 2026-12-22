import { readFileSync } from 'node:fs';
import { buildMessageV2 } from '../src/format2.js';
import { commitPayload, planAlerts, planDate } from '../src/rotation.js';
import { expandTasksForDate, sortTasksForDisplay } from '../src/tasks.js';

const read = (n: string) => JSON.parse(readFileSync(`/tmp/live3/${n}.json`, 'utf8'));
const sheet = JSON.parse(readFileSync(new URL('../data/medicine_rotation.json', import.meta.url), 'utf8'));

const settings = read('settings')[0];
const tasks = read('tasks');
const exams = read('exams');
const members = read('members');

// In-memory rotations built from the sheet, so nothing is written anywhere.
const rotations = [
  { id: 'r-alef', name: 'تحضير حالة الباطنة — مجموعة (A) أ', subject_key: 'medicine_a_alef', students_per_slot: 2, next_index: 4, active: true },
  { id: 'r-baa', name: 'تحضير حالة الباطنة — مجموعة (A) ب', subject_key: 'medicine_a_baa', students_per_slot: 2, next_index: 4, active: true },
];
const rotationMembers: any[] = [];
for (const [key, id] of [['medicine_a_alef', 'r-alef'], ['medicine_a_baa', 'r-baa']] as const) {
  (sheet.groups[key].queue as string[]).forEach((name, index) => {
    const match = members.find((m: any) => m.name.trim() === name.trim())
      ?? members.find((m: any) => m.name.trim().startsWith(name.trim()) || name.trim().startsWith(m.name.trim()));
    if (match) rotationMembers.push({ id: `${id}-${index}`, rotation_id: id, member_id: match.id, position: index + 1, active: true });
  });
}
const dataset = { members, rotations, rotationMembers, assignments: [], dayOverrides: [], medicineRotation: sheet };

for (const date of ['2026-12-15', '2026-12-16']) {
  const plan = planDate(date, tasks, dataset);
  const alerts = planAlerts(date, tasks, dataset);
  const dayTasks = sortTasksForDisplay(expandTasksForDate(tasks, date));
  const message = buildMessageV2({
    mode: 'evening', targetDate: date, todayDate: '2026-12-15', tasks: dayTasks,
    plans: plan.plans, exams, settings, alerts,
  });
  console.log(`\n================ ${date} ================`);
  console.log(message.text);
  console.log('--- mentions:', JSON.stringify(message.mentions));
  console.log('--- commit:', JSON.stringify(commitPayload(plan.plans)));
  console.log('--- alert-only:', JSON.stringify(commitPayload(alerts)));
}
