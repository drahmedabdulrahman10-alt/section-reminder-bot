/**
 * Baileys auth state stored in the `wa_auth` table.
 *
 * `wa_auth` has RLS enabled with no policies, so only the service role (the
 * bot) can read or write it. Values are stored with Baileys' BufferJSON
 * replacer/reviver so Buffers survive the jsonb round trip.
 */

import {
  BufferJSON,
  initAuthCreds,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataTypeMap,
  type SignalKeyStore,
} from 'baileys';
import type { SupabaseClient } from '@supabase/supabase-js';

const CREDS_ID = 'creds';
const CHUNK_SIZE = 100;

function keyRowId(type: string, id: string): string {
  return `key:${type}:${id}`;
}

function encode(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, BufferJSON.replacer));
}

function decode<T>(value: unknown): T {
  return JSON.parse(JSON.stringify(value), BufferJSON.reviver) as T;
}

export interface SupabaseAuthState {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  flush: () => Promise<void>;
  clear: () => Promise<void>;
}

export async function useSupabaseAuthState(client: SupabaseClient): Promise<SupabaseAuthState> {
  let lastWrite: Promise<void> = Promise.resolve();

  const readValue = async (id: string): Promise<unknown | null> => {
    const { data, error } = await client.from('wa_auth').select('data').eq('id', id).maybeSingle();
    if (error) throw new Error(`فشل قراءة جلسة واتساب: ${error.message}`);
    return data ? decode<unknown>((data as { data: unknown }).data) : null;
  };

  const writeValues = async (rows: { id: string; data: unknown }[]): Promise<void> => {
    for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
      const chunk = rows.slice(start, start + CHUNK_SIZE).map((row) => ({
        id: row.id,
        data: encode(row.data),
        updated_at: new Date().toISOString(),
      }));
      const { error } = await client.from('wa_auth').upsert(chunk, { onConflict: 'id' });
      if (error) throw new Error(`فشل حفظ جلسة واتساب: ${error.message}`);
    }
  };

  const storedCreds = await readValue(CREDS_ID);
  const creds: AuthenticationCreds = storedCreds
    ? (storedCreds as AuthenticationCreds)
    : initAuthCreds();

  const keys: SignalKeyStore = {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
      const result: { [id: string]: SignalDataTypeMap[T] } = {};
      const values = await Promise.all(
        ids.map(async (id) => ({ id, value: await readValue(keyRowId(type, id)) })),
      );
      for (const entry of values) {
        if (entry.value !== null && entry.value !== undefined) {
          result[entry.id] = entry.value as SignalDataTypeMap[T];
        }
      }
      return result;
    },
    set: async (data) => {
      const rows: { id: string; data: unknown }[] = [];
      const deletions: string[] = [];
      for (const type of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
        const bucket = data[type];
        if (!bucket) continue;
        for (const id of Object.keys(bucket)) {
          const value = (bucket as Record<string, unknown>)[id];
          if (value === null || value === undefined) {
            deletions.push(keyRowId(type, id));
          } else {
            rows.push({ id: keyRowId(type, id), data: value });
          }
        }
      }
      lastWrite = (async () => {
        if (rows.length > 0) await writeValues(rows);
        if (deletions.length > 0) {
          const { error } = await client.from('wa_auth').delete().in('id', deletions);
          if (error) throw new Error(`فشل تحديث جلسة واتساب: ${error.message}`);
        }
      })();
      await lastWrite;
    },
  };

  const saveCreds = async (): Promise<void> => {
    lastWrite = writeValues([{ id: CREDS_ID, data: creds }]);
    await lastWrite;
  };

  const flush = async (): Promise<void> => {
    await lastWrite;
  };

  const clear = async (): Promise<void> => {
    const { error } = await client.from('wa_auth').delete().neq('id', '');
    if (error) throw new Error(`فشل تفريغ جلسة واتساب: ${error.message}`);
  };

  return { state: { creds, keys }, saveCreds, flush, clear };
}
