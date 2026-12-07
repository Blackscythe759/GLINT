import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Optional shared board. When the two VITE_SUPABASE_* values are present the game
 * talks to a Supabase project through anonymous auth + security-definer RPCs.
 * Without them it stays on the local device board.
 *
 * Only the publishable/anon key is ever shipped. It is safe to expose because the
 * database revokes direct table access and the RPCs enforce row ownership.
 */
const URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const ANON = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

export const cloudEnabled = Boolean(URL && ANON);

export type CloudState = 'local' | 'connecting' | 'online' | 'offline';
export type CloudResult = 'ok' | 'taken' | 'full' | 'invalid' | 'auth' | 'error';
export interface CloudClear {
  name: string;
  floor: number;
}
export interface SaveNameResult {
  ok: boolean;
  message?: string;
  /** saved locally while the shared board was unreachable */
  warning?: boolean;
}

let client: SupabaseClient | null = null;
let authPromise: Promise<void> | null = null;

function sb(): SupabaseClient {
  if (!client) {
    client = createClient(URL!, ANON!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

/** Rejects a hung backend instead of leaving the menu stuck on "connecting". */
function timed<T>(p: PromiseLike<T>, ms = 9000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('NETWORK_TIMEOUT')), ms);
    Promise.resolve(p).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** Every device gets an anonymous Supabase identity; it owns only its own names. */
async function ensureAuth(): Promise<void> {
  if (!cloudEnabled) throw new Error('NO_CLOUD');
  const { data } = await sb().auth.getSession();
  if (data.session) return;
  if (!authPromise) {
    authPromise = (async () => {
      const { error } = await sb().auth.signInAnonymously();
      if (error) throw new Error(error.message);
    })();
    authPromise.catch(() => {
      authPromise = null;
    });
  }
  await authPromise;
}

function statusOf(raw: unknown): CloudResult {
  const payload = Array.isArray(raw) ? raw[0] : raw;
  const status = payload && typeof payload === 'object' ? (payload as { status?: unknown }).status : null;
  if (status === 'ok' || status === 'taken' || status === 'full' || status === 'invalid' || status === 'auth') {
    return status;
  }
  return 'error';
}

export async function fetchBoard(): Promise<CloudClear[]> {
  if (!cloudEnabled) return [];
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('get_board'));
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) return [];
  return data
    .map((row) => {
      const r = row as { name?: unknown; floor?: unknown };
      return {
        name: typeof r.name === 'string' ? r.name : '',
        floor: typeof r.floor === 'number' ? r.floor : 0,
      };
    })
    .filter((r) => r.name && r.floor >= 1 && r.floor <= 100)
    .slice(0, 1000);
}

/** Reserves a name for this device without putting a 0-floor row on the board. */
export async function claimName(name: string): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('claim_name', { p_name: name }));
  if (error) throw new Error(error.message);
  return statusOf(data);
}

/** Raises the device's own row to the highest floor it has cleared. */
export async function submitClear(name: string, floor: number): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('submit_clear', { p_name: name, p_floor: floor }));
  if (error) throw new Error(error.message);
  return statusOf(data);
}
