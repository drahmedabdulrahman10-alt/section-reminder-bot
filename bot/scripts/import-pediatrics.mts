/**
 * Import a pediatrics dual-queue seed (rosters + two parallel rotations).
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   npx tsx scripts/import-pediatrics.mts /path/seed.json [--dry-run]
 *
 * The shape is the medicine dual-rotation import: two parallel queues, one
 * rotation row per queue, rotation_members in the seed's position order, and a
 * pointer (next_index) that the weekly planner advances.
 *
 * Members are matched by the same Arabic-tolerant name key the planner uses, so
 * a student who is already on file keeps their row and their phone. Two extra
 * tolerances are applied and reported rather than applied silently:
 *   - a name that differs only in the last character of its last token
 *     (مين / مينا) is the same student;
 *   - a name that differs only by a trailing or missing token is the same
 *     student (same rule as membersByNames).
 */

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { normalizeArabicName } from '../src/rotation.js';

interface SeedMember {
  position: number;
  sheet_num: number;
  name: string;
}

interface Seed {
  description?: string;
  rules?: Record<string, unknown>;
  rosters: Record<string, { label?: string; count?: number; members: SeedMember[] }>;
}

interface RotationSpec {
  subjectKey: string;
  name: string;
  studentsPerSlot: number;
  nextIndex: number;
  rosterKey: string;
}

const args = process.argv.slice(2);
const seedPath = args.find((arg) => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');
if (!seedPath) {
  console.error('usage: import-pediatrics.mts <seed.json> [--dry-run]');
  process.exit(1);
}

const url = process.env.SUPABASE_URL ?? 'https://bzriwxpbewkjrbrgnedh.supabase.co';
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) {
  console.error('SUPABASE_SERVICE_ROLE_KEY is required');
  process.exit(1);
}

const seed = JSON.parse(readFileSync(seedPath, 'utf8')) as Seed;
const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const rotations: RotationSpec[] = [
  { subjectKey: 'pediatrics_g1', name: 'تحضير حالة الأطفال — مجموعة 1', studentsPerSlot: 2, nextIndex: 6, rosterKey: 'pediatrics_g1' },
  { subjectKey: 'pediatrics_g2', name: 'تحضير حالة الأطفال — مجموعة 2', studentsPerSlot: 2, nextIndex: 6, rosterKey: 'pediatrics_g2' },
];

/** Last-token variant: ابانوب … مين / ابانوب … مينا. */
function sameButLastChar(a: string, b: string): boolean {
  const left = normalizeArabicName(a);
  const right = normalizeArabicName(b);
  if (left === right) return true;
  if (Math.abs(left.length - right.length) !== 1) return false;
  const [longer, shorter] = left.length > right.length ? [left, right] : [right, left];
  return longer.slice(0, -1) === shorter;
}

async function main() {
  const { data: members, error: membersError } = await client.from('members').select('*');
  if (membersError) throw membersError;
  const { data: existingRotations, error: rotationsError } = await client.from('rotations').select('*');
  if (rotationsError) throw rotationsError;

  const live = members ?? [];
  const byKey = new Map<string, (typeof live)[number]>();
  for (const member of live) {
    const key = normalizeArabicName(member.name);
    if (!byKey.has(key)) byKey.set(key, member);
  }

  const matched: { member: (typeof live)[number]; via: string }[] = [];
  const toInsert: SeedMember[] = [];
  const notes: string[] = [];

  const rosterEntries = rotations.flatMap((spec) =>
    (seed.rosters[spec.rosterKey]?.members ?? []).map((member) => ({ spec, member })),
  );

  const takenIds = new Set<string>();

  for (const { spec, member } of rosterEntries) {
    const nameKey = normalizeArabicName(member.name);
    let hit = byKey.get(nameKey);
    let via = 'exact';
    if (!hit) {
      const variant = live.find((candidate) => !takenIds.has(candidate.id) && sameButLastChar(candidate.name, member.name));
      if (variant) {
        hit = variant;
        via = `last-char variant of «${variant.name}»`;
      }
    }
    if (!hit) {
      const prefix = live.find((candidate) => {
        if (takenIds.has(candidate.id)) return false;
        const candidateKey = normalizeArabicName(candidate.name);
        return candidateKey.startsWith(`${nameKey} `) || nameKey.startsWith(`${candidateKey} `);
      });
      if (prefix) {
        hit = prefix;
        via = `token variant of «${prefix.name}»`;
      }
    }
    if (hit) {
      if (takenIds.has(hit.id)) notes.push(`DUPLICATE MATCH: ${member.name} (#${member.sheet_num}) matched a member already used by another seed row`);
      takenIds.add(hit.id);
      matched.push({ member: hit, via });
      if (via !== 'exact') notes.push(`${spec.rosterKey} #${member.sheet_num} ${member.name} → live «${hit.name}» (${via})`);
    } else {
      toInsert.push(member);
    }
  }

  const unusedLive = live.filter((member) => !takenIds.has(member.id));

  console.log(`seed rows: ${rosterEntries.length} | matched: ${matched.length} | new members: ${toInsert.length}`);
  console.log('NEW MEMBERS TO INSERT:');
  for (const member of toInsert) console.log(`  #${member.sheet_num} ${member.name}`);
  console.log('MATCH NOTES:');
  for (const note of notes) console.log(`  ${note}`);
  console.log('LIVE MEMBERS NOT IN THIS SEED (left untouched):');
  for (const member of unusedLive) console.log(`  ${member.name} (phone=${member.phone ?? '-'})`);

  const existingKeys = new Set((existingRotations ?? []).map((rotation) => rotation.subject_key));
  for (const spec of rotations) {
    console.log(
      `rotation ${spec.subjectKey}: ${existingKeys.has(spec.subjectKey) ? 'EXISTS, will be reset' : 'new'} | ${spec.name} | slot=${spec.studentsPerSlot} next=${spec.nextIndex} | roster=${seed.rosters[spec.rosterKey]?.members.length ?? 0}`,
    );
  }
  const stale = (existingRotations ?? []).filter(
    (rotation) => rotation.subject_key === 'pediatrics' || (rotation.subject_key ?? '').startsWith('pediatrics_') && !rotations.some((spec) => spec.subjectKey === rotation.subject_key),
  );
  console.log(`old single-queue pediatrics rotation: ${stale.length === 0 ? 'none found' : stale.map((r) => r.name).join(', ')}`);

  if (dryRun) {
    console.log('\nDRY RUN — nothing written.');
    return;
  }

  // 1. members
  const maxOrder = live.reduce((max, member) => Math.max(max, member.list_order ?? 0), 0);
  let order = maxOrder;
  const insertedMembers: { id: string; name: string }[] = [];
  for (const member of toInsert) {
    order += 1;
    const { data, error } = await client
      .from('members')
      .insert({ name: member.name, phone: null, nickname: null, list_order: order, active: true })
      .select('id, name')
      .single();
    if (error) throw error;
    insertedMembers.push(data as { id: string; name: string });
  }
  console.log(`inserted members: ${insertedMembers.length}`);

  // 2. rotations + rotation_members
  const memberIdByName = new Map<string, string>();
  for (const member of live) memberIdByName.set(normalizeArabicName(member.name), member.id);
  for (const member of insertedMembers) memberIdByName.set(normalizeArabicName(member.name), member.id);
  for (const match of matched) memberIdByName.set(normalizeArabicName(match.member.name), match.member.id);

  for (const spec of rotations) {
    const existing = (existingRotations ?? []).find((rotation) => rotation.subject_key === spec.subjectKey);
    let rotationId = existing?.id;
    if (rotationId) {
      const { error } = await client
        .from('rotations')
        .update({ name: spec.name, students_per_slot: spec.studentsPerSlot, next_index: spec.nextIndex, active: true })
        .eq('id', rotationId);
      if (error) throw error;
      const { error: clearError } = await client.from('rotation_members').delete().eq('rotation_id', rotationId);
      if (clearError) throw clearError;
    } else {
      const { data, error } = await client
        .from('rotations')
        .insert({ name: spec.name, subject_key: spec.subjectKey, students_per_slot: spec.studentsPerSlot, next_index: spec.nextIndex, active: true })
        .select('id')
        .single();
      if (error) throw error;
      rotationId = (data as { id: string }).id;
    }

    const rows: { rotation_id: string; member_id: string; position: number; active: boolean }[] = [];
    const missing: string[] = [];
    for (const member of seed.rosters[spec.rosterKey]?.members ?? []) {
      const memberId =
        memberIdByName.get(normalizeArabicName(member.name)) ??
        matched.find((match) => sameButLastChar(match.member.name, member.name))?.member.id;
      if (!memberId) {
        missing.push(`#${member.sheet_num} ${member.name}`);
        continue;
      }
      rows.push({ rotation_id: rotationId, member_id: memberId, position: member.position, active: true });
    }
    if (missing.length > 0) console.log(`  ${spec.subjectKey}: MISSING ${missing.join(' | ')}`);
    const { error: insertError } = await client.from('rotation_members').insert(rows);
    if (insertError) throw insertError;
    console.log(`  ${spec.subjectKey}: ${rows.length} members written, id=${rotationId}`);
  }

  // 3. verify what landed
  const { data: after } = await client
    .from('rotations')
    .select('id, name, subject_key, students_per_slot, next_index, active')
    .in('subject_key', rotations.map((spec) => spec.subjectKey));
  console.log('\nLIVE ROTATIONS NOW:');
  for (const rotation of after ?? []) {
    const { count } = await client
      .from('rotation_members')
      .select('id', { count: 'exact', head: true })
      .eq('rotation_id', rotation.id);
    console.log(`  ${rotation.subject_key} | ${rotation.name} | slot=${rotation.students_per_slot} next=${rotation.next_index} active=${rotation.active} | members=${count}`);
  }
  const { count: totalMembers } = await client.from('members').select('id', { count: 'exact', head: true });
  console.log(`members table total: ${totalMembers}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
