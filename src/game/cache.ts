/**
 * HMAC-signed local profile cache.
 *
 * Client-side code can never be tamper-proof, so this is a deterrent only: the
 * signature makes "edit localStorage, reload" fail with a reset instead of
 * granting free currency. The server profile remains the source of truth.
 */

const KEY_STORAGE = 'glint.cache.key.v1';
const SIG_STORAGE = 'glint.profile.sig.v1';
const MANAGED_STORAGE = 'glint.profile.server.v1';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string | null): void {
  try {
    const s = storage();
    if (!s) return;
    if (value === null) s.removeItem(key);
    else s.setItem(key, value);
  } catch {
    /* storage can be blocked; the in-memory copy still works */
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(keyText: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(keyText),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return toHex(new Uint8Array(sig));
}

export function saveCacheKey(key: string | null): void {
  writeRaw(KEY_STORAGE, key);
}

export function cacheKey(): string | null {
  const key = readRaw(KEY_STORAGE);
  return key && key.length >= 32 ? key : null;
}

/** Marks the local profile as a cache of server data, enabling verification. */
export function markServerManaged(): void {
  writeRaw(MANAGED_STORAGE, '1');
}

export function isServerManaged(): boolean {
  return readRaw(MANAGED_STORAGE) === '1';
}

export function clearSignature(): void {
  writeRaw(SIG_STORAGE, null);
}

export function clearCacheMeta(): void {
  writeRaw(SIG_STORAGE, null);
  writeRaw(MANAGED_STORAGE, null);
}

/** Signs the exact serialized profile that will be stored. */
export async function signProfile(raw: string): Promise<void> {
  const key = cacheKey();
  if (!key) return;
  try {
    const sig = await hmacHex(key, raw);
    writeRaw(SIG_STORAGE, sig);
  } catch {
    /* WebCrypto unavailable: fall back to range checks only */
  }
}

/** True when the stored profile still matches the server-issued signature. */
export async function verifyProfile(raw: string): Promise<boolean> {
  const key = cacheKey();
  const sig = readRaw(SIG_STORAGE);
  if (!key || !sig) return false;
  try {
    const expected = await hmacHex(key, raw);
    if (expected.length !== sig.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
    return diff === 0;
  } catch {
    return false;
  }
}
