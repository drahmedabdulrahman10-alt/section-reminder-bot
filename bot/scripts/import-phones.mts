/**
 * Load phone numbers onto existing members from a name,phone CSV.
 *
 *   npx tsx scripts/import-phones.mts /path/phones.csv [--dry-run]
 *
 * Matching is by the same Arabic-tolerant name key the planner uses. A row that
 * matches nothing, or more than one member, is reported and left alone; a new
 * member is never created from a phone row.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { normalizeArabicName } from '../src/rotation.js';

const args = process.argv.slice(2);
const csvPath = args.find((arg) => !arg.startsWith('--'));
const dryRun = args.includes('--dry-run');
const skipNames = (args.find((arg) => arg.startsWith('--skip=')) ?? '').replace('--skip=', '').split('|').filter(Boolean);
if (!csvPath) {
  console.error('usage: import-phones.mts <phones.csv> [--dry-run] [--skip="name|name"]');
  process.exit(1);
}

const rows = readFileSync(csvPath, 'utf8')
  .replace(/^\uFEFF/, '')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const match = line.match(/^"([^"]*)"\s*,\s*(.+)$/) ?? line.match(/^([^,]*),(.+)$/);
    if (!match) throw new Error(`unreadable row: ${line}`);
    return { name: match[1].trim(), phone: match[2].replace(/[^\d]/g, '') };
  });

const client = createClient(
  process.env.SUPABASE_URL ?? 'https://bzriwxpbewkjrbrgnedh.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const { data: members, error } = await client.from('members').select('id,name,phone');
if (error) throw error;
const byKey = new Map<string, { id: string; name: string; phone: string | null }[]>();
for (const member of members ?? []) {
  const key = normalizeArabicName(member.name);
  if (!byKey.has(key)) byKey.set(key, []);
  byKey.get(key)!.push(member);
}

const updates: { id: string; name: string; phone: string; was: string | null }[] = [];
const missing: string[] = [];
const ambiguous: string[] = [];
const skipped: string[] = [];
const seenPhones = new Map<string, string>();

for (const row of rows) {
  if (skipNames.some((name) => normalizeArabicName(name) === normalizeArabicName(row.name))) {
    skipped.push(`${row.name} (${row.phone}) — held back`);
    continue;
  }
  const hits = byKey.get(normalizeArabicName(row.name)) ?? [];
  if (hits.length === 0) {
    missing.push(`${row.name} (${row.phone})`);
    continue;
  }
  if (hits.length > 1) {
    ambiguous.push(`${row.name} → ${hits.map((hit) => hit.name).join(' | ')}`);
    continue;
  }
  const target = hits[0];
  if (seenPhones.has(row.phone)) {
    ambiguous.push(`${row.name} shares phone ${row.phone} with ${seenPhones.get(row.phone)}`);
    continue;
  }
  seenPhones.set(row.phone, row.name);
  updates.push({ id: target.id, name: target.name, phone: row.phone, was: target.phone });
}

console.log(`rows=${rows.length} to update=${updates.length} missing=${missing.length} ambiguous=${ambiguous.length} skipped=${skipped.length}`);
for (const line of missing) console.log(`  MISSING: ${line}`);
for (const line of ambiguous) console.log(`  AMBIGUOUS: ${line}`);
for (const line of skipped) console.log(`  SKIPPED: ${line}`);
for (const update of updates) console.log(`  ${update.name}: ${update.was ?? '(none)'} → ${update.phone}`);

if (dryRun) {
  console.log('DRY RUN — nothing written.');
  process.exit(0);
}

for (const update of updates) {
  const { error: updateError } = await client.from('members').update({ phone: update.phone }).eq('id', update.id);
  if (updateError) throw updateError;
}
const { data: after } = await client.from('members').select('id,name,phone').not('phone', 'is', null).order('list_order');
console.log(`members with a phone now: ${after?.length ?? 0}`);
