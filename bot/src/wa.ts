/**
 * One place that opens a WhatsApp connection with the session stored in
 * Supabase, so `pair`, `groups` and `send` behave the same way.
 */

import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  type WASocket,
} from 'baileys';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useSupabaseAuthState, type SupabaseAuthState } from './auth-supabase.js';

export const LOGGED_OUT_MESSAGE = 'الجلسة اتقفلت — شغّل npm run pair تاني';

/** Same shape as Baileys' ILogger, without importing the internal type. */
interface QuietLogger {
  level: string;
  child: (obj: Record<string, unknown>) => QuietLogger;
  trace: (obj: unknown, msg?: string) => void;
  debug: (obj: unknown, msg?: string) => void;
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
}

function createLogger(): QuietLogger {
  const build = (level: string): QuietLogger => ({
    level,
    child: () => build(level),
    trace: () => undefined,
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  });
  return build('silent');
}

export class LoggedOutError extends Error {
  constructor() {
    super(LOGGED_OUT_MESSAGE);
    this.name = 'LoggedOutError';
  }
}

export interface SocketHandle {
  sock: WASocket;
  auth: SupabaseAuthState;
}

/** Creates a Baileys socket wired to the Supabase auth state (not yet open). */
export async function createSocket(client: SupabaseClient): Promise<SocketHandle> {
  const auth = await useSupabaseAuthState(client);

  let version: [number, number, number] | undefined;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch {
    // The bundled version is a fine fallback; the server tells us if it is too old.
  }

  const sock = makeWASocket({
    auth: auth.state,
    ...(version ? { version } : {}),
    browser: Browsers.ubuntu('Chrome'),
    logger: createLogger(),
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    connectTimeoutMs: 60_000,
    defaultQueryTimeoutMs: 60_000,
    keepAliveIntervalMs: 30_000,
  });

  sock.ev.on('creds.update', () => {
    void auth.saveCreds().catch((error: unknown) => {
      console.error('⚠️ فشل حفظ بيانات الجلسة:', error);
    });
  });

  return { sock, auth };
}

export interface WaitOptions {
  timeoutMs?: number;
  onQr?: (qr: string) => void;
}

/** Resolves when the connection opens, rejects on timeout or logout. */
export function waitForOpen(sock: WASocket, options: WaitOptions = {}): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`واتساب ماردش في الوقت المحدد (${Math.round(timeoutMs / 1000)} ثانية).`));
    }, timeoutMs);

    const onUpdate = (update: {
      connection?: string;
      lastDisconnect?: { error?: unknown };
      qr?: string;
    }): void => {
      if (update.qr && options.onQr) options.onQr(update.qr);
      if (update.connection === 'open') {
        cleanup();
        resolve();
        return;
      }
      if (update.connection === 'close') {
        const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } })
          ?.output?.statusCode;
        cleanup();
        if (statusCode === DisconnectReason.loggedOut) {
          reject(new LoggedOutError());
        } else {
          const error = new Error(`الاتصال قفل (كود ${statusCode ?? 'غير معروف'}).`) as Error & {
            statusCode?: number;
          };
          error.statusCode = statusCode;
          reject(error);
        }
      }
    };

    const cleanup = (): void => {
      clearTimeout(timer);
      sock.ev.off('connection.update', onUpdate as never);
    };

    sock.ev.on('connection.update', onUpdate as never);
  });
}

export interface WhatsAppSession extends SocketHandle {
  flush: () => Promise<void>;
  close: () => Promise<void>;
}

/** Opens a ready-to-use session. */
export async function connectWhatsApp(
  client: SupabaseClient,
  options: WaitOptions = {},
): Promise<WhatsAppSession> {
  const handle = await createSocket(client);
  await waitForOpen(handle.sock, options);
  return {
    ...handle,
    flush: handle.auth.flush,
    close: async () => {
      try {
        await handle.auth.saveCreds();
        await handle.auth.flush();
      } finally {
        await handle.sock.end(undefined);
      }
    },
  };
}

/** `2010...:12@s.whatsapp.net` and `2010...@s.whatsapp.net` -> `2010...` */
export function bareJid(jid: string | undefined | null): string {
  if (!jid) return '';
  const [user] = jid.split('@');
  return (user ?? '').split(':')[0] ?? '';
}
