/**
 * Import the psychiatry case-prep rotation (single queue, 7 per slot) and turn
 * case prep on for its practicals.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   npx tsx scripts/import-psychiatry.mts /path/seed.json [--dry-run]
 *
 * Members are matched by the same Arabic-tolerant name key the planner uses, so
 * an existing student keeps their row and their phone. Nothing is renamed and
 * nothing is deactivated.
 */

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { normalizeArabicName } from '../src/rotation.js';

interface SeedMember {
  position: number;
  name: string;
}

interface Seed {
  description?: string;
  rules?: Record<string, unknown>;
  roster: SeedMember[];
}

const args = process.argv.slice(2);
const seedPath = args.find((arg) => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');
if (!seedPath) {
  console.error('usage: import-psychiatry.mts <seed.json> [--dry-run]');
  process.exit(1);
}

const url = process.env.SUPABASE_URL ?? 'https://bzriwxpbewkjrbrgnedh.supabase.co';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) {
  console.error('SUPABASE_SERVICE_ROLE_KEY is required');
  process.exit(1);
}

const SPEC = {
  subjectKey: 'psychiatry',
  name: 'تحضير حالة الطب النفسي — مجموعة (2)',
  studentsPerSlot: 7,
  nextIndex: 0,
  prepFrom: '2026-12-29',
};

const seed = JSON.parse(readFileSync(seedPath, 'utf8')) as Seed;
const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function main() {
  const { data: members, error: membersError } = await client.from('members').select('*');
  if (membersError) throw membersError;
  const { data: rotations, error: rotationsError } = await client.from('rotations').select('*');
  if (rotationsError) throw rotationsError;

  const live = members ?? [];
  const byKey = new Map<string, (typeof live)[number]>();
  const duplicateKeys = new Set<string>();
  for (const member of live) {
    const key = normalizeArabicName(member.name);
    if (byKey.has(key)) duplicateKeys.add(key);
    else byKey.set(key, member);
  }

  const matched: (typeof live)[number][] = [];
  const toInsert: SeedMember[] = [];
  const notes: string[] = [];
  const taken = new Set<string>();

  for (const entry of seed.roster) {
    const nameKey = normalizeArabicName(entry.name);
    if (duplicateKeys.has(nameKey)) {
      notes.push(`AMBIGUOUS: «${entry.name}» matches more than one live member by name key`);
    }
    const hit = byKey.get(nameKey);
    if (hit) {
      if (taken.has(hit.id)) notes.push(`DUPLICATE: «${entry.name}» reuses a member already taken`);
      taken.add(hit.id);
      matched.push(hit);
    } else {
      toInsert.push(entry);
    }
  }

  const existingRotation = (rotations ?? []).find((rotation) => rotation.subject_key === SPEC.subjectKey);
  const prepTasks = await client
    .from('tasks')
    .select('id,task_date,title,category,subject_key,needs_case_prep')
    .eq('subject_key', SPEC.subjectKey)
    .eq('category', 'practical')
    .gte('task_date', SPEC.prepFrom)
    .order('task_date');

  console.log(`seed: ${seed.roster.length} | matched: ${matched.length} | new members: ${toInsert.length}`);
  console.log('NEW MEMBERS:');
  for (const entry of toInsert) console.log(`  #${entry.position} ${entry.name}`);
  for (const note of notes) console.log(`  ${note}`);
  console.log(
    `rotation: ${existingRotation ? `EXISTS (${existingRotation.id}) — will be reset` : 'new'} | ${SPEC.name} | slot=${SPEC.studentsPerSlot} next=${SPEC.nextIndex}`,
  );
  console.log(`other rotations on subject_key psychiatry: ${(rotations ?? []).filter((r) => r.subject_key === SPEC.subjectKey).length}`);
  console.log(`psychiatry practicals from ${SPEC.prepFrom}: ${prepTasks.data?.length ?? 0} (${(prepTasks.data ?? []).filter((t) => t.needs_case_prep).length} already flagged)`);
  for (const task of prepTasks.data ?? []) {
    console.log(`  ${task.task_date} ${task.title} prep=${task.needs_case_prep}`);
  }

  if (dryRun) {
    console.log('\nDRY RUN — nothing written.');
    return;
  }

  // 1. new members
  let order = live.reduce((max, member) => Math.max(max, member.list_order ?? 0), 0);
  const insertedIds = new Map<string, string>();
  for (const entry of toInsert) {
    order += 1;
    const { data, error } = await client
      .from('members')
      .insert({ name: entry.name, phone: null, nickname: null, list_order: order, active: true })
      .select('id')
      .single();
    if (error) throw error;
    insertedIds.set(normalizeArabicName(entry.name), (data as { id: string }).id);
  }
  console.log(`inserted members: ${insertedIds.size}`);

  // 2. rotation + members
  let rotationId = existingRotation?.id as string | undefined;
  if (rotationId) {
    const { error } = await client
      .from('rotations')
      .update({ name: SPEC.name, students_per_slot: SPEC.studentsPerSlot, next_index: SPEC.nextIndex, active: true })
      .eq('id', rotationId);
    if (error) throw error;
    const { error: clearError } = await client.from('rotation_members').delete().eq('rotation_id', rotationId);
    if (clearError) throw clearError;
  } else {
    const { data, error } = await client
      .from('rotations')
      .insert({
        name: SPEC.name,
        subject_key: SPEC.subjectKey,
        students_per_slot: SPEC.studentsPerSlot,
        next_index: SPEC.nextIndex,
        active: true,
      })
      .select('id')
      .single();
    if (error) throw error;
    rotationId = (data as { id: string }).id;
  }

  const rows: { rotation_id: string; member_id: string; position: number; active: boolean }[] = [];
  const missing: string[] = [];
  for (const entry of seed.roster) {
    const nameKey = normalizeArabicName(entry.name);
    const memberId = byKey.get(nameKey)?.id ?? insertedIds.get(nameKey);
    if (!memberId) {
      missing.push(`#${entry.position} ${entry.name}`);
      continue;
    }
    rows.push({ rotation_id: rotationId, member_id: memberId, position: entry.position, active: true });
  }
  if (missing.length > 0) console.log(`MISSING: ${missing.join(' | ')}`);
  const { error: rowsError } = await client.from('rotation_members').insert(rows);
  if (rowsError) throw rowsError;
  console.log(`rotation_members written: ${rows.length} (rotation ${rotationId})`);

  // 3. case prep on the practicals
  const { data: updated, error: updateError } = await client
    .from('tasks')
    .update({ needs_case_prep: true })
    .eq('subject_key', SPEC.subjectKey)
    .eq('category', 'practical')
    .gte('task_date', SPEC.prepFrom)
    .select('id,task_date,needs_case_prep');
  if (updateError) throw updateError;
  console.log(`tasks with case prep on: ${updated?.length ?? 0}`);

  // 4. read back
  const { data: after } = await client
    .from('rotations')
    .select('id,name,subject_key,students_per_slot,next_index,active')
    .eq('subject_key', SPEC.subjectKey);
  const { count: memberCount } = await client
    .from('rotation_members')
    .select('id', { count: 'exact', head: true })
    .eq('rotation_id', rotationId);
  const { count: totalMembers } = await client.from('members').select('id', { count: 'exact', head: true });
  console.log('LIVE:', JSON.stringify(after), `members in queue: ${memberCount}`, `members table: ${totalMembers}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
