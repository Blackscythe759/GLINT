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
  // A returning OAuth redirect must finish its code exchange before we report
  // an identity, otherwise a stale persisted guest session wins the race and
  // the Google sign-in looks like it silently did nothing. The snapshot covers
  // the case where the library has already stripped the params from the URL.
  if (hasOAuthReturn()) {
    await completeOAuthReturn();
  }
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
    // Linking a Google identity that already belongs to the player's OLD
    // account fails here (identity_already_exists). That is the recovery case:
    // do NOT silently redirect into a fresh sign-in (which would discard this
    // device's guest progress without warning) and do NOT loop the player back
    // to "link Google" forever. Tell them, and let the explicit "sign in to
    // existing account" action recover the old save with their consent.
    const msg = `${error.message ?? ''} ${error.code ?? ''}`.toLowerCase();
    if (msg.includes('already') || msg.includes('exists') || error.code === 'identity_already_exists') {
      return {
        ok: false,
        message:
          'That Google account already has a GLINT account. Tap SIGN IN TO EXISTING GOOGLE ACCOUNT below to get your old save back.',
      };
    }
    return { ok: false, message: 'Could not link Google. Please try again.' };
  }
  const { error } = await sb().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: oauthRedirect(), queryParams: { prompt: 'select_account' } },
  });
  if (error) return { ok: false, message: error.message };
  return { ok: true };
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
  oauthReturnPromise = null;
  await ensureAuth();
}

export async function signOutAccount(): Promise<void> {
  if (!cloudEnabled) return;
  await sb().auth.signOut({ scope: 'local' });
  authPromise = null;
  oauthReturnPromise = null;
}

let client: SupabaseClient | null = null;
let authPromise: Promise<void> | null = null;
let oauthReturnPromise: Promise<{ ok: boolean; message?: string }> | null = null;

// Snapshot the OAuth return BEFORE the auth client exists. We keep
// detectSessionInUrl OFF (below) so auth-js never auto-exchanges and strips
// the params during init — with it on, the library consumed the single-use
// code + PKCE verifier first and our explicit exchange then failed with
// "code verifier not found", leaving the player as a guest who is asked to
// link Google again. Capturing the code/error at module load makes the
// exchange in completeOAuthReturn() the ONLY exchange, race-free.
interface OAuthReturnSnapshot {
  code: string | null;
  error: string | null;
  /** implicit-flow hash tokens, if the server ever returns them */
  hashAccessToken: string | null;
  hashRefreshToken: string | null;
  hasReturn: boolean;
}
let oauthSnapshot: OAuthReturnSnapshot | null = null;

function snapshotOAuthReturn(): OAuthReturnSnapshot {
  if (oauthSnapshot) return oauthSnapshot;
  const empty: OAuthReturnSnapshot = { code: null, error: null, hashAccessToken: null, hashRefreshToken: null, hasReturn: false };
  if (typeof window === 'undefined') return (oauthSnapshot = empty);
  try {
    const params = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const error = params.get('error_description') || hash.get('error_description') || params.get('error') || hash.get('error');
    oauthSnapshot = {
      code: params.get('code'),
      error: error ? error.replace(/\+/g, ' ') : null,
      hashAccessToken: hash.get('access_token'),
      hashRefreshToken: hash.get('refresh_token'),
      hasReturn: Boolean(params.get('code') || error || hash.get('access_token')),
    };
  } catch {
    oauthSnapshot = empty;
  }
  return oauthSnapshot;
}
// Capture now, at module load, before anything creates the auth client.
snapshotOAuthReturn();

function sb(): SupabaseClient {
  if (!client) {
    client = createClient(URL!, ANON!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // OFF on purpose: completeOAuthReturn() performs the one and only
        // PKCE exchange from the module-load snapshot. With URL detection on,
        // auth-js init exchanges (or strips) the code first, burning the
        // single-use code/verifier before our code runs — the classic
        // "signed in with Google but still asked to link" loop.
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
    });
  }
  return client;
}

/** True when the browser has just returned from an OAuth provider redirect. */
function hasOAuthReturn(): boolean {
  if (snapshotOAuthReturn().hasReturn) return true;
  if (typeof window === 'undefined') return false;
  const search = window.location.search || '';
  const hash = window.location.hash || '';
  return (
    search.includes('code=') ||
    search.includes('error') ||
    hash.includes('access_token=') ||
    hash.includes('error')
  );
}

/** Human message for a failed code exchange — never the raw library error. */
function oauthExchangeMessage(error: { message?: string; code?: string } | null): string {
  const text = `${error?.message ?? ''} ${error?.code ?? ''}`.toLowerCase();
  if (text.includes('already') || text.includes('exists')) {
    return 'That Google account is already linked to a GLINT account. Use SIGN IN TO EXISTING GOOGLE ACCOUNT to get your save back.';
  }
  if (text.includes('verifier') || text.includes('code challenge') || text.includes('pkce')) {
    return 'Google sign-in did not finish (the sign-in expired before it completed). Please tap CONTINUE WITH GOOGLE and try again in this browser.';
  }
  if (text.includes('invalid') || text.includes('expired') || text.includes('code')) {
    return 'Google sign-in did not finish (that sign-in link is invalid or expired). Please tap CONTINUE WITH GOOGLE and try again.';
  }
  return 'Google sign-in did not complete. Please try again.';
}

/**
 * Completes the OAuth return before any anonymous guest sign-in is attempted.
 * Supabase may land with ?code=... (PKCE). Exchanging it explicitly removes a
 * boot race where ensureAuth() creates/reuses a guest session and the returned
 * Google account never becomes the active UI identity. Also surfaces failures
 * (including ?error=... from a cancelled/failed consent) instead of silently
 * remaining signed in as a guest.
 */
export async function completeOAuthReturn(): Promise<{ ok: boolean; returned?: boolean; message?: string }> {
  if (!cloudEnabled) return { ok: true };
  // Single-flight: every caller (boot effect, auth listener, ensureAuth)
  // shares this one promise, so the single-use code is exchanged exactly once.
  oauthReturnPromise ??= (async () => {
    const snap = snapshotOAuthReturn();
    if (!snap.hasReturn) return { ok: true };
    try {
      if (snap.code) {
        const { error } = await sb().auth.exchangeCodeForSession(snap.code);
        if (error) return { ok: false, returned: true, message: oauthExchangeMessage(error) };
        // The exchange saved a session; it must be the Google account, not a
        // leftover anonymous guest, or recovery silently did nothing.
        const { data } = await sb().auth.getSession();
        const user = data.session?.user;
        if (!user || user.is_anonymous) {
          return {
            ok: false,
            returned: true,
            message: 'Google sign-in did not finish linking your account. Please tap CONTINUE WITH GOOGLE and try again.',
          };
        }
        return { ok: true, returned: true };
      }
      if (snap.hashAccessToken && snap.hashRefreshToken) {
        // Defensive: the server should return ?code= for our PKCS client, but
        // accept an implicit hash return if it ever happens.
        const { error } = await sb().auth.setSession({
          access_token: snap.hashAccessToken,
          refresh_token: snap.hashRefreshToken,
        });
        if (error) return { ok: false, returned: true, message: oauthExchangeMessage(error) };
        return { ok: true, returned: true };
      }
      if (snap.error) return { ok: false, returned: true, message: snap.error };
      return { ok: true, returned: true };
    } catch {
      return { ok: false, returned: true, message: 'Google sign-in did not complete. Please try again.' };
    } finally {
    // Remove OAuth params from the URL so a reload does not re-exchange a
    // single-use code (which would error) and so the address bar stays clean.
    try {
      const url = new globalThis.URL(window.location.href);
      url.searchParams.delete('code');
      url.searchParams.delete('sb_flow_id');
      url.searchParams.delete('error');
      url.searchParams.delete('error_description');
      url.searchParams.delete('error_code');
      if (url.hash.includes('access_token=') || url.hash.includes('error')) url.hash = '';
      window.history.replaceState({}, document.title, url.toString());
    } catch {
      /* history manipulation is best-effort */
    }
    }
  })();
  return oauthReturnPromise;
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
  // Never race a returning OAuth sign-in with a fresh anonymous guest: finish
  // (or fail) the provider exchange first, then reuse whatever session exists.
  if (hasOAuthReturn()) {
    await completeOAuthReturn();
  }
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

export interface RunOutcome {
  cleared: boolean;
  flawless: boolean;
  wasBoss: boolean;
  wasMiniBoss: boolean;
  kills: number;
  motes: number;
  slicedBullets: number;
  bestChain: number;
  maxMult: number;
  score: number;
  damageTaken: number;
  bossDamage: number;
}

export interface RunProof {
  runToken: string;
  floor: number;
  result: RunOutcome;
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

/** The authoritative server profile returned by get_profile / finish_run / purchases. */
export interface ServerProfileState {
  shards: number;
  totalShardsEarned: number;
  shopCurrency: number;
  unlockedFloor: number;
  clearedFloors: number[];
  bestScore: number;
  stats: Record<string, number>;
  equippedSkills: string[];
  equippedUltimate: string | null;
  skin: string;
  ownedSkins: string[];
  achievements: string[];
  walletUpdatedAt: number;
}

export interface RewardBreakdown {
  clearShards: number;
  firstClearShards: number;
  flawlessShards: number;
  bossBounty: number;
  combatShards: number;
  achievementShards: number;
  total: number;
}

export interface ServerProfileResult {
  status: CloudResult;
  name: string;
  profile: ServerProfileState | null;
  upgrades: Record<string, number>;
  cacheKey: string | null;
  reward?: number;
  achievementReward?: number;
  firstClear?: boolean;
  /** server-recorded save-edit count; 3+ hides the leaderboard row */
  tamperFlag: number;
  /** present on finish_run: the server's own payout calculation */
  breakdown?: RewardBreakdown;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

function parseServerProfile(raw: unknown): ServerProfileResult {
  const payload = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null;
  const status = payload?.status as string | undefined;
  const mapped: CloudResult =
    status === 'ok' || status === 'empty' || status === 'auth' || status === 'invalid' || status === 'rate'
      ? status
      : 'error';
  const p = payload?.profile as Record<string, unknown> | null | undefined;
  const profile: ServerProfileState | null = p
    ? {
        shards: num(p.shards),
        totalShardsEarned: num(p.totalShardsEarned),
        shopCurrency: num(p.shopCurrency),
        unlockedFloor: num(p.unlockedFloor, 1),
        clearedFloors: Array.isArray(p.clearedFloors)
          ? p.clearedFloors.filter((f): f is number => typeof f === 'number')
          : [],
        bestScore: num(p.bestScore),
        stats: p.stats && typeof p.stats === 'object' ? (p.stats as Record<string, number>) : {},
        equippedSkills: strList(p.equippedSkills),
        equippedUltimate: typeof p.equippedUltimate === 'string' ? p.equippedUltimate : null,
        skin: typeof p.skin === 'string' ? p.skin : 'default',
        ownedSkins: strList(p.ownedSkins),
        achievements: strList(p.achievements),
        walletUpdatedAt: num(p.walletUpdatedAt),
      }
    : null;
  const upgrades =
    payload?.upgrades && typeof payload.upgrades === 'object'
      ? Object.fromEntries(
          Object.entries(payload.upgrades as Record<string, unknown>).filter(
            (entry): entry is [string, number] => typeof entry[1] === 'number',
          ),
        )
      : {};
  return {
    status: mapped,
    name: typeof payload?.name === 'string' ? payload.name : '',
    profile,
    upgrades,
    cacheKey: typeof payload?.cacheKey === 'string' ? payload.cacheKey : null,
    reward: typeof payload?.reward === 'number' ? payload.reward : undefined,
    achievementReward:
      typeof payload?.achievementReward === 'number' ? payload.achievementReward : undefined,
    firstClear: typeof payload?.firstClear === 'boolean' ? payload.firstClear : undefined,
    tamperFlag: num(payload?.tamperFlag),
    breakdown: (() => {
      const b = payload?.breakdown as Record<string, unknown> | undefined;
      if (!b || typeof b !== 'object') return undefined;
      return {
        clearShards: num(b.clearShards),
        firstClearShards: num(b.firstClearShards),
        flawlessShards: num(b.flawlessShards),
        bossBounty: num(b.bossBounty),
        combatShards: num(b.combatShards),
        achievementShards: num(b.achievementShards),
        total: num(b.total),
      };
    })(),
  };
}

/** Reads the server-owned wallet, unlocks and upgrades. */
export async function getServerProfile(): Promise<ServerProfileResult> {
  if (!cloudEnabled) return { status: 'empty', name: '', profile: null, upgrades: {}, cacheKey: null, tamperFlag: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('get_profile', { p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return parseServerProfile(data);
}

/**
 * Closes a server-timed run. The server validates the token, duration and stats
 * and computes the reward itself; the client never sends a payout.
 */
export async function finishRun(token: string, result: RunOutcome): Promise<ServerProfileResult> {
  if (!cloudEnabled) return { status: 'ok', name: '', profile: null, upgrades: {}, cacheKey: null, tamperFlag: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('finish_run', {
      p_token: token,
      p_result: result,
      p_device_secret: deviceSecret(),
    }),
  );
  if (error) throw new Error(error.message);
  return parseServerProfile(data);
}

/** Buys the next level of an arrow stat, skill or ultimate on the server wallet. */
export async function buyUpgrade(itemId: string): Promise<ServerProfileResult> {
  if (!cloudEnabled) return { status: 'ok', name: '', profile: null, upgrades: {}, cacheKey: null, tamperFlag: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('buy_upgrade', { p_item_id: itemId, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return parseServerProfile(data);
}

/** Buys or equips a skin / skill tome. */
export async function buyItem(itemId: string): Promise<ServerProfileResult> {
  if (!cloudEnabled) return { status: 'ok', name: '', profile: null, upgrades: {}, cacheKey: null, tamperFlag: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('buy_item', { p_item_id: itemId, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return parseServerProfile(data);
}

/** Equips or unequips a skill, ultimate or skin. */
export async function equipItem(itemId: string): Promise<ServerProfileResult> {
  if (!cloudEnabled) return { status: 'ok', name: '', profile: null, upgrades: {}, cacheKey: null, tamperFlag: 0 };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('equip', { p_item_id: itemId, p_device_secret: deviceSecret() }),
  );
  if (error) throw new Error(error.message);
  return parseServerProfile(data);
}

export interface RunHistoryEntry {
  floor: number;
  cleared: boolean;
  reward: number;
  at: number;
}

/** Read-only summary of this account's validated runs (newest first). */
export async function getRunHistory(limit = 10): Promise<{ status: CloudResult; runs: RunHistoryEntry[] }> {
  if (!cloudEnabled) return { status: 'empty', runs: [] };
  await timed(ensureAuth());
  const { data, error } = await timed(
    sb().rpc('get_run_history', { p_limit: limit }),
  );
  if (error) throw new Error(error.message);
  const payload = (Array.isArray(data) ? data[0] : data) as { status?: string; runs?: unknown } | null;
  const status: CloudResult =
    payload?.status === 'ok' || payload?.status === 'auth' ? payload.status : 'error';
  const runs = Array.isArray(payload?.runs)
    ? payload.runs
        .map((row) => {
          const r = row as Record<string, unknown>;
          return {
            floor: num(r.floor, 0),
            cleared: r.cleared === true,
            reward: num(r.reward),
            at: num(r.at),
          };
        })
        .filter((r) => r.floor >= 1 && r.floor <= 200)
    : [];
  return { status, runs };
}

/** Reports a failed local-cache check so the server can hide and rate-limit it. */
export async function flagTamper(reason: string): Promise<void> {
  if (!cloudEnabled) return;
  try {
    await timed(ensureAuth());
    await timed(sb().rpc('flag_tamper', { p_reason: reason }));
  } catch {
    /* best effort */
  }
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
