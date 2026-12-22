/** Prints the message the formatter builds for a given date, even on a rest day. Read-only. */
import 'dotenv/config';
import { createServiceClient, loadExams, loadSettings } from '../src/supabase.js';
import { buildMessageV2 } from '../src/format2.js';

const target = process.argv[2] ?? '2026-12-10';
const today = process.argv[3] ?? '2026-12-09';

const client = createServiceClient();
const [settings, exams] = await Promise.all([loadSettings(client), loadExams(client)]);
const result = buildMessageV2({
  mode: 'evening',
  targetDate: target,
  todayDate: today,
  tasks: [],
  plans: [],
  exams,
  settings,
  publicUrl: process.env.PUBLIC_SITE_URL,
});
console.log(result.text);
console.log('--- footer_text:', JSON.stringify(settings.footer_text), 'public_view_enabled:', settings.public_view_enabled, 'send_empty_day:', settings.send_empty_day);
