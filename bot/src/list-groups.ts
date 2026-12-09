/**
 * Prints every WhatsApp group the bot number is in, with its JID.
 * Paste the JID into the dashboard's Settings page.
 *
 *   npm run groups
 */

import 'dotenv/config';
import { createServiceClient } from './supabase.js';
import { connectWhatsApp } from './wa.js';

async function main(): Promise<number> {
  const client = createServiceClient();
  const session = await connectWhatsApp(client);
  try {
    const groups = await session.sock.groupFetchAllParticipating();
    const rows = Object.values(groups)
      .map((group) => ({
        name: group.subject ?? '(بدون اسم)',
        jid: group.id,
        size: group.participants?.length ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

    if (rows.length === 0) {
      console.log('مفيش جروبات. ضيف رقم البوت للجروب الأول.');
      return 0;
    }

    console.log('');
    console.log('الجروبات اللي رقم البوت موجود فيها:');
    console.log('-----------------------------------');
    for (const row of rows) {
      console.log(`${row.name}  (${row.size} عضو)`);
      console.log(`  ${row.jid}`);
      console.log('');
    }
    return 0;
  } finally {
    await session.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error('❌ فشل قراءة الجروبات:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
