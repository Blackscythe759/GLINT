import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { MAX_FLOOR } from './config';

/**
 * Optional shared board. When the two VITE_SUPABASE_* values are present the game
 * talks to a Supabase project through anonymous auth + security-definer RPCs.
 * Without them it stays on the local device board.
 *
 * Only the publishable/anon key is ever shipped. It is safe to expose because the
 * database revokes direct table access and the RPCs enforce row ownership.
 */
const DEV_BUILD = import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === '1';
const DEV_URL = (import.meta.env.VITE_SUPABASE_URL_DEV as string | undefined)?.trim();
const DEV_ANON = (import.meta.env.VITE_SUPABASE_ANON_KEY_DEV as string | undefined)?.trim();
// Development builds never fall back to the live project. Cloud is disabled
// until a separate test project is supplied through the _DEV variables.
const URL = (DEV_BUILD ? DEV_URL : (import.meta.env.VITE_SUPABASE_URL as string | undefined))?.trim();
const ANON = (DEV_BUILD ? DEV_ANON : (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined))?.trim();

if (DEV_BUILD && !URL && !import.meta.env.VITE_SUPABASE_URL_DEV) {
  console.warn('GLINT dev build: shared cloud is disabled. Set VITE_SUPABASE_URL_DEV / VITE_SUPABASE_ANON_KEY_DEV to a test project.');
}

export const cloudEnabled = Boolean(URL && ANON);

export type CloudState = 'local' | 'connecting' | 'online' | 'offline';
export type CloudResult = 'ok' | 'empty' | 'taken' | 'full' | 'invalid' | 'auth' | 'rate' | 'stale' | 'error';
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

export interface AuthUser {
  id: string;
  email: string | null;
  name: string | null;
  avatar: string | null;
  anonymous: boolean;
}

function authUserOf(user: User | null | undefined): AuthUser | null {
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return {
    id: user.id,
    email: typeof user.email === 'string' ? user.email : null,
    name: typeof meta.full_name === 'string' ? meta.full_name : typeof meta.name === 'string' ? meta.name : null,
    avatar: typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
    anonymous: !!user.is_anonymous,
  };
}

/** Current Supabase identity, or null when cloud sync is off/signed out. */
export async function getAuthUser(): Promise<AuthUser | null> {
  if (!cloudEnabled) return null;
  const { data } = await sb().auth.getSession();
  return authUserOf(data.session?.user);
}

/** Subscribes to sign-in/sign-out events from the Supabase auth client. */
export function onAuthChange(cb: (user: AuthUser | null) => void): () => void {
  if (!cloudEnabled) return () => undefined;
  const { data } = sb().auth.onAuthStateChange((_event, session) => cb(authUserOf(session?.user)));
  return () => data.subscription.unsubscribe();
}

function oauthRedirect(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

/**
 * Connects Google to this player. Guests try to link first so their existing
 * device progress keeps the same Supabase user; other sessions use sign-in.
 */
export async function connectGoogle(preserveGuestProgress = true): Promise<{ ok: boolean; message?: string }> {
  if (!cloudEnabled) return { ok: false, message: 'Cloud save is not configured.' };
  const current = await getAuthUser();
  if (preserveGuestProgress && current?.anonymous) {
    const { error } = await sb().auth.linkIdentity({
      provider: 'google',
      options: { redirectTo: oauthRedirect() },
    });
    if (!error) return { ok: true };
    // The Google identity may already belong to another account; fall back to
    // a normal sign-in so the player can recover that save instead.
  }
  const { error } = await sb().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: oauthRedirect(), queryParams: { prompt: 'select_account' } },
  });
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/**
 * Guest progress handed to the Google account across the OAuth redirect.
 *
 * Linking a guest to Google fails when the Google identity already belongs to
 * another account (or manual linking is off). The fallback sign-in then lands
 * on a different Supabase user that does not own the guest's leaderboard row,
 * so the save looked lost. Before leaving, the guest mints a single-use link
 * code; once signed in, the Google account claims the row with it.
 */
const PENDING_TRANSFER_KEY = 'glint.pending-transfer.v1';
const PENDING_TRANSFER_TTL_MS = 5 * 60 * 1000; // matches the server's link-code expiry

export interface PendingTransfer {
  code: string;
  name: string;
  at: number;
}

export function savePendingTransfer(t: PendingTransfer): void {
  try {
    localStorage.setItem(PENDING_TRANSFER_KEY, JSON.stringify(t));
  } catch {
    /* storage blocked: the transfer cannot survive the redirect */
  }
}

export function takePendingTransfer(): PendingTransfer | null {
  try {
    const raw = localStorage.getItem(PENDING_TRANSFER_KEY);
    localStorage.removeItem(PENDING_TRANSFER_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw) as Partial<PendingTransfer>;
    if (typeof t.code !== 'string' || typeof t.name !== 'string' || typeof t.at !== 'number') return null;
    if (Date.now() - t.at > PENDING_TRANSFER_TTL_MS) return null;
    return { code: t.code, name: t.name, at: t.at };
  } catch {
    return null;
  }
}

export function hasPendingTransfer(): boolean {
  try {
    return localStorage.getItem(PENDING_TRANSFER_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Reads and strips an OAuth error that Supabase put in the URL after a failed
 * redirect (for example a Google identity that is already linked elsewhere).
 */
export function consumeOAuthError(): string | null {
  if (typeof window === 'undefined') return null;
  const url = new globalThis.URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const desc =
    url.searchParams.get('error_description') ?? hash.get('error_description') ??
    url.searchParams.get('error') ?? hash.get('error');
  if (!desc) return null;
  for (const k of ['error', 'error_code', 'error_description']) {
    url.searchParams.delete(k);
    hash.delete(k);
  }
  const h = hash.toString();
  window.history.replaceState(null, '', `${url.pathname}${url.search}${h ? `#${h}` : ''}`);
  return desc.replace(/\+/g, ' ');
}

/** Explicit sign-in to an existing Google account (does not link this guest). */
export async function signInWithGoogle(): Promise<{ ok: boolean; message?: string }> {
  if (!cloudEnabled) return { ok: false, message: 'Cloud save is not configured.' };
  const { error } = await sb().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: oauthRedirect(), queryParams: { prompt: 'select_account' } },
  });
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/** Drops the Google session and returns to a fresh anonymous guest. */
export async function continueAsGuest(): Promise<void> {
  if (!cloudEnabled) return;
  await sb().auth.signOut({ scope: 'local' });
  authPromise = null;
  await ensureAuth();
}

export async function signOutAccount(): Promise<void> {
  if (!cloudEnabled) return;
  await sb().auth.signOut({ scope: 'local' });
  authPromise = null;
}

let client: SupabaseClient | null = null;
let authPromise: Promise<void> | null = null;

function sb(): SupabaseClient {
  if (!client) {
    client = createClient(URL!, ANON!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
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
  if (
    status === 'ok' ||
    status === 'taken' ||
    status === 'full' ||
    status === 'invalid' ||
    status === 'auth' ||
    status === 'rate' ||
    status === 'stale'
  ) {
    return status;
  }
  return 'error';
}

// A per-device secret is generated once and stored locally. The server only
// stores its SHA-256 hash. Google accounts are identified by auth.uid() and do
// not need it, but guests must present it for every write.
const DEVICE_SECRET_KEY = 'glint.device.secret.v1';
let cachedDeviceSecret: string | null = null;

export function deviceSecret(): string {
  if (cachedDeviceSecret) return cachedDeviceSecret;
  try {
    const saved = localStorage.getItem(DEVICE_SECRET_KEY);
    if (saved && saved.length >= 16) {
      cachedDeviceSecret = saved;
      return saved;
    }
  } catch {
    /* storage may be blocked; use an in-memory secret for this session */
  }
  const fresh =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  cachedDeviceSecret = fresh;
  try {
    localStorage.setItem(DEVICE_SECRET_KEY, fresh);
  } catch {
    /* ignore */
  }
  return fresh;
}

export interface RunToken {
  token: string;
  floor: number;
  minSeconds: number;
  expiresIn: number;
}

/** Opens a server-timed run. submitClear rejects a clear without a fresh token. */
export async function startRun(floor: number): Promise<RunToken | null> {
  if (!cloudEnabled) return null;
  try {
    await timed(ensureAuth());
    const { data, error } = await timed(
      sb().rpc('start_run', { p_floor: floor, p_device_secret: deviceSecret() }),
    );
    if (error) return null;
    const payload = (Array.isArray(data) ? data[0] : data) as
      | { status?: string; token?: string; floor?: number; min_seconds?: number; expires_in?: number }
      | null;
    if (payload?.status !== 'ok' || typeof payload.token !== 'string') return null;
    return {
      token: payload.token,
      floor: typeof payload.floor === 'number' ? payload.floor : floor,
      minSeconds: typeof payload.min_seconds === 'number' ? payload.min_seconds : 5,
      expiresIn: typeof payload.expires_in === 'number' ? payload.expires_in : 900,
    };
  } catch {
    return null;
  }
}

export interface ClearProof {
  runToken: string;
  floor: number;
  stats: { kills: number; score: number; damageTaken: number };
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
    .filter((r) => r.name && r.floor >= 1 && r.floor <= MAX_FLOOR)
    .slice(0, 1000);
}

/** Reserves a name for this device without putting a 0-floor row on the board. */
export async function claimName(name: string): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('claim_name', { p_name: name, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return statusOf(data);
}

/** Raises the device's own row to the highest floor it has cleared. */
export async function submitClear(
  name: string,
  floor: number,
  proof: ClearProof,
): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('submit_clear', {
      p_name: name,
      p_floor: floor,
      p_run_token: proof.runToken,
      p_device_secret: deviceSecret(),
      p_stats: proof.stats,
    }),
  );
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
  const { data, error } = await timed(
    sb().rpc('generate_link_code', { p_name: name, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; code?: string; expires_in?: number } | null;
  const status = payload?.status;
  if (status === 'ok' && payload?.code) {
    return { ok: true, code: payload.code, expiresIn: payload.expires_in ?? 300 };
  }
  if (status === 'taken') return { ok: false, message: 'This name is not owned by this device.' };
  if (status === 'invalid') return { ok: false, message: 'Use a valid claimed name.' };
  if (status === 'rate') return { ok: false, message: 'Too many attempts. Try again later.' };
  if (status === 'auth') return { ok: false, message: 'Shared sign-in is unavailable.' };
  return { ok: false, message: 'Could not generate a link code.' };
}

/** Consumes a link code on a new device: transfers ownership and returns the save. */
export async function claimViaCode(code: string): Promise<ClaimCodeResult> {
  if (!cloudEnabled) return { ok: false, message: 'Shared board is not configured.' };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('claim_via_code', { p_code: code, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; name?: string; floor?: number; save?: unknown } | null;
  const status = payload?.status;
  if (status === 'ok') {
    return { ok: true, name: payload?.name, floor: payload?.floor, save: payload?.save };
  }
  if (status === 'invalid') return { ok: false, message: 'That code is invalid or expired. Generate a new one.' };
  if (status === 'rate') return { ok: false, message: 'Too many attempts. Try again later.' };
  if (status === 'auth') return { ok: false, message: 'Shared sign-in is unavailable.' };
  return { ok: false, message: 'Could not claim that code.' };
}

/** Pushes the owning device's cloud save. */
export async function pushSave(name: string, save: unknown): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('push_save', { p_name: name, p_save: save, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return statusOf(data);
}

/** Pulls the signed-in account's save without needing the claimed name. */
export async function pullMySave(): Promise<{ status: CloudResult; name: string; save: unknown; floor: number }> {
  if (!cloudEnabled) return { status: 'ok', name: '', save: null, floor: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(sb().rpc('pull_my_save'));
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; name?: string; save?: unknown; floor?: number } | null;
  const status = payload?.status;
  const r: CloudResult = status === 'ok' || status === 'empty' || status === 'auth' ? status : 'error';
  return {
    status: r,
    name: typeof payload?.name === 'string' ? payload.name : '',
    save: payload?.save ?? null,
    floor: typeof payload?.floor === 'number' ? payload.floor : 0,
  };
}

/** Stores this account's learned play profile (guests included). */
export async function pushPlayAnalysis(analysis: unknown): Promise<CloudResult> {
  if (!cloudEnabled) return 'ok';
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('push_play_analysis', { p_analysis: analysis, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return statusOf(data);
}

/** Pulls the learned play profile for the signed-in account. */
export async function pullPlayAnalysis(): Promise<{ status: CloudResult; analysis: unknown }> {
  if (!cloudEnabled) return { status: 'empty', analysis: null };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('pull_play_analysis', { p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; analysis?: unknown } | null;
  const status = payload?.status;
  return {
    status: status === 'ok' || status === 'empty' || status === 'auth' ? status : 'error',
    analysis: payload?.analysis ?? null,
  };
}

/** Pulls the owning device's cloud save. */
export async function pullSave(name: string): Promise<{ status: CloudResult; save: unknown; floor: number }> {
  if (!cloudEnabled) return { status: 'ok', save: null, floor: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('pull_save', { p_name: name, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; save?: unknown; floor?: number } | null;
  const status = payload?.status;
  const r = status === 'ok' || status === 'taken' || status === 'full' || status === 'invalid' || status === 'auth' ? (status as CloudResult) : 'error';
  return { status: r, save: payload?.save ?? null, floor: typeof payload?.floor === 'number' ? payload.floor : 0 };
}
