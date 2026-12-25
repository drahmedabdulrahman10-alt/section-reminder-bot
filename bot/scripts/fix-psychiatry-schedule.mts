/**
 * Align the psychiatry practicals' case prep with the corrected seed: eight
 * fixed Tuesdays only, single pass, no wrap.
 *
 *   npx tsx scripts/fix-psychiatry-schedule.mts /path/seed.json [--dry-run]
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

interface Seed {
  scheduled_tuesdays: { round_date_tue: string; students: { num: number }[] }[];
}

const args = process.argv.slice(2);
const seedPath = args.find((arg) => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');
if (!seedPath) {
  console.error('usage: fix-psychiatry-schedule.mts <seed.json> [--dry-run]');
  process.exit(1);
}
const client = createClient(
  process.env.SUPABASE_URL ?? 'https://bzriwxpbewkjrbrgnedh.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const seed = JSON.parse(readFileSync(seedPath, 'utf8')) as Seed;
const keep = new Set(seed.scheduled_tuesdays.map((session) => session.round_date_tue));

const { data: tasks, error } = await client
  .from('tasks')
  .select('id,task_date,needs_case_prep')
  .eq('subject_key', 'psychiatry')
  .eq('category', 'practical')
  .gte('task_date', '2026-12-29')
  .order('task_date');
if (error) throw error;

const toSet = (tasks ?? []).filter((task) => keep.has(task.task_date) && !task.needs_case_prep);
const toClear = (tasks ?? []).filter((task) => !keep.has(task.task_date) && task.needs_case_prep);
const alreadyOk = (tasks ?? []).filter((task) => keep.has(task.task_date) === task.needs_case_prep);

console.log(`psychiatry practicals from 2026-12-29: ${tasks?.length ?? 0}`);
console.log(`sessions kept (${keep.size}): ${[...keep].sort().join(' ')}`);
console.log(`already correct: ${alreadyOk.length}`);
console.log(`to set (${toSet.length}): ${toSet.map((t) => t.task_date).join(' ')}`);
console.log(`to CLEAR (${toClear.length}): ${toClear.map((t) => t.task_date).join(' ')}`);

if (dryRun) {
  console.log('DRY RUN — nothing written.');
  process.exit(0);
}

for (const task of toSet) {
  const { error: setError } = await client.from('tasks').update({ needs_case_prep: true }).eq('id', task.id);
  if (setError) throw setError;
}
for (const task of toClear) {
  const { error: clearError } = await client.from('tasks').update({ needs_case_prep: false }).eq('id', task.id);
  if (clearError) throw clearError;
}

const { data: after } = await client
  .from('tasks')
  .select('task_date,needs_case_prep')
  .eq('subject_key', 'psychiatry')
  .eq('category', 'practical')
  .gte('task_date', '2026-12-29')
  .order('task_date');
console.log('AFTER:');
for (const task of after ?? []) console.log(`  ${task.task_date} prep=${task.needs_case_prep}`);
