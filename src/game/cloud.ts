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

export interface LinkCodeResult {
  ok: boolean;
  code?: string;
  expiresIn?: number;
  message?: string;
}
export interface ClaimCodeResult {
  ok: boolean;
  name?: string;
  floor?: number;
  save?: unknown;
  message?: string;
}

/** Mints a short-lived single-use link code for the named save. Owner only. */
export async function generateLinkCode(name: string): Promise<LinkCodeResult> {
  if (!cloudEnabled) return { ok: false, message: 'Shared board is not configured.' };
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('generate_link_code', { p_name: name }));
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; code?: string; expires_in?: number } | null;
  const status = payload?.status;
  if (status === 'ok' && payload?.code) {
    return { ok: true, code: payload.code, expiresIn: payload.expires_in ?? 600 };
  }
  if (status === 'taken') return { ok: false, message: 'This name is not owned by this device.' };
  if (status === 'invalid') return { ok: false, message: 'Use a valid claimed name.' };
  if (status === 'auth') return { ok: false, message: 'Shared sign-in is unavailable.' };
  return { ok: false, message: 'Could not generate a link code.' };
}

/** Consumes a link code on a new device: transfers ownership and returns the save. */
export async function claimViaCode(code: string): Promise<ClaimCodeResult> {
  if (!cloudEnabled) return { ok: false, message: 'Shared board is not configured.' };
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('claim_via_code', { p_code: code }));
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; name?: string; floor?: number; save?: unknown } | null;
  const status = payload?.status;
  if (status === 'ok') {
    return { ok: true, name: payload?.name, floor: payload?.floor, save: payload?.save };
  }
  if (status === 'invalid') return { ok: false, message: 'That code is invalid or expired. Generate a new one.' };
  if (status === 'auth') return { ok: false, message: 'Shared sign-in is unavailable.' };
  return { ok: false, message: 'Could not claim that code.' };
}

/** Pushes the owning device's cloud save. */
export async function pushSave(name: string, save: unknown): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('push_save', { p_name: name, p_save: save }));
  if (error) throw new Error(error.message);
  return statusOf(data);
}

/** Pulls the owning device's cloud save. */
export async function pullSave(name: string): Promise<{ status: CloudResult; save: unknown; floor: number }> {
  if (!cloudEnabled) return { status: 'ok', save: null, floor: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('pull_save', { p_name: name }));
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; save?: unknown; floor?: number } | null;
  const status = payload?.status;
  const r = status === 'ok' || status === 'taken' || status === 'full' || status === 'invalid' || status === 'auth' ? (status as CloudResult) : 'error';
  return { status: r, save: payload?.save ?? null, floor: typeof payload?.floor === 'number' ? payload.floor : 0 };
}
