/**
 * One-time pairing: links the secondary WhatsApp number to the bot and stores
 * the session in Supabase. Run it on your own machine, never in CI.
 *
 *   npm run pair            # asks for the bot number, prints a pairing code
 *   npm run pair -- --reset # throws away the stored session first
 *   npm run pair -- --timeout=70  # give up (and let a wrapper retry) sooner
 */

import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import qrcode from 'qrcode-terminal';
import { createServiceClient } from './supabase.js';
import { createSocket, waitForOpen } from './wa.js';
import { normalizeEgyptPhone } from './time.js';

function parseFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

async function askPhone(): Promise<string | null> {
  const fromArg = argValue('phone');
  if (fromArg) return normalizeEgyptPhone(fromArg);
  // Non-interactive runs (a log, a sandbox, a script) set BOT_PHONE_NUMBER.
  const fromEnv = process.env.BOT_PHONE_NUMBER?.trim();
  if (fromEnv) return normalizeEgyptPhone(fromEnv);
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question('اكتب رقم واتساب البوت بالصيغة الدولية (مثال 201012345678): ');
    return normalizeEgyptPhone(answer.trim());
  } finally {
    rl.close();
  }
}

async function main(): Promise<number> {
  const client = createServiceClient();

  if (parseFlag('reset')) {
    const { error } = await client.from('wa_auth').delete().neq('id', '');
    if (error) throw new Error(`فشل تفريغ الجلسة القديمة: ${error.message}`);
    console.log('🧹 تم مسح الجلسة القديمة.');
  }

  const phone = await askPhone();
  const { sock, auth } = await createSocket(client);
  let pairingRequested = false;

  if (phone) {
    // The socket needs a moment before WhatsApp accepts a pairing request.
    setTimeout(() => {
      if (pairingRequested) return;
      pairingRequested = true;
      sock
        .requestPairingCode(phone)
        .then((code) => {
          console.log('');
          console.log('🔑 كود الربط بتاعك: ' + code);
          console.log('افتح واتساب على الموبايل بتاع البوت:');
          console.log('  الإعدادات → الأجهزة المرتبطة → ربط جهاز → الربط برقم الهاتف');
          console.log('واكتب الكود اللي فوق. عندك دقيقتين تقريبًا.');
          console.log('');
        })
        .catch((error: unknown) => {
          console.error('⚠️ ماقدرتش أطلب كود الربط، هجرب أعرض QR بدالها:', error);
        });
    }, 2000);
  }

  const timeoutArg = argValue('timeout');
  const timeoutMs = timeoutArg ? Number(timeoutArg) * 1000 : 180_000;

  // WhatsApp answers a successful pairing by closing the socket with 515
  // (restart required). That is success, not failure: the creds are already
  // saved, so reconnect with them and wait for the connection to open.
  let current = sock;
  let reconnects = 0;
  for (;;) {
    try {
      await waitForOpen(current, {
        timeoutMs,
        onQr: (qr) => {
          if (phone) return;
          console.log('📷 امسح الكود ده من واتساب (الأجهزة المرتبطة):');
          qrcode.generate(qr, { small: true });
        },
      });
      break;
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 515 && reconnects < 3) {
        reconnects += 1;
        console.log('🔁 واتساب طلب إعادة الاتصال بعد الربط، بنكمل…');
        const next = await createSocket(client);
        current = next.sock;
        continue;
      }
      throw error;
    }
  }

  await auth.saveCreds();
  await auth.flush();
  console.log('✅ تم الربط وحفظ الجلسة في Supabase.');
  console.log('   الخطوة اللي بعدها: npm run groups');
  await sock.end(undefined);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error('❌ فشل الربط:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
