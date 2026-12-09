# GLINT security model

The browser only ever receives the Supabase publishable/anon key. There is no
`service_role` key in the client. Every table has RLS enabled and all direct
`INSERT` / `UPDATE` / `DELETE` grants are revoked from `anon` and `authenticated`.

## Server-authoritative economy

The wallet, upgrades, unlocks, scores and leaderboard floor live on the server.
A player can only read their own rows, and only through RPCs:

| Table | Holds |
| --- | --- |
| `profiles` | name, shards, total earned, cores, unlocked floor, cleared floors, best score, stats, loadout, skins, achievements, tamper flag |
| `upgrades` | arrow / skill / ultimate levels per account |
| `runs` | single-use server-timed run tokens and validated results |
| `rate_limits` | per-account sliding-window counters |
| `status_catalog` | server-side prices (`upgrade_catalog`, `skin_catalog`, `tome_catalog`) |

`push_save` and `submit_clear` were **removed**. There is no RPC that accepts a
currency amount, an upgrade level, a reward or a user id from the client.

| Function | Enforces |
| --- | --- |
| `get_profile(p_device_secret)` | Creates the caller's profile on first use, returns profile + upgrades + an HMAC cache key. Only `auth.uid()` data. |
| `start_run(p_floor, p_device_secret)` | Floor must be `<= unlocked_floor`; 30 starts/minute; returns a single-use 30-minute token. |
| `finish_run(p_token, p_result, p_device_secret)` | Token ownership, unused, unexpired; minimum elapsed time (`8 + floor * 0.06`, capped 8–20s); floor within unlocked; stat bounds. Recomputes the full shard/core payout server-side, updates the wallet, unlocks the next floor, grants the floor-boss skill, inserts run history, updates the leaderboard floor. Single-use. |
| `buy_upgrade(p_item_id, p_device_secret)` | Catalog item only, level below max, skills/ultimates must already be earned, cost checked against the server wallet, then deducted. |
| `buy_item(p_item_id, p_device_secret)` | Skins cost cores and require the boss-clear milestone; tomes cost cores. Buying an owned skin equips it. |
| `equip(p_item_id, p_device_secret)` | Only owned skills/ultimates/skins; at most three skills. |
| `flag_tamper(p_reason)` | Increments a server counter, hides the player from the board at 3 flags and rate-limits further economy writes. |
| `claim_name(p_name, p_device_secret)` | 3–16 letters/digits/underscore, blocked words, case-insensitive uniqueness, 5 claims/hour, guest device-secret hash. |
| `pull_save` / `pull_my_save` | Read-only legacy snapshot for older clients. |
| `push_play_analysis` / `pull_play_analysis` | Owner + guest secret, 64 KB maximum. |
| `generate_link_code` / `claim_via_code` | 16-character code, 5-minute expiry, single use, 5 failures/hour, same error for wrong/expired. Claiming transfers the server profile, upgrades and runs. |
| `get_board()` | Public projection of name + floor only, excluding flagged/hidden profiles. |

All `SECURITY DEFINER` functions use `search_path = ''` and fully qualified
object names. Functions are revoked from `public` and `anon`; player RPCs are
granted only to `authenticated`. Guests are Supabase anonymous-auth users, so
they use the `authenticated` role.

Leaderboard rows advance only inside `finish_run`. There is no client path that
can raise a floor, add shards, buy a level or set a score.

## Client cache (deterrent only)

Local storage is untrusted. It keeps preferences (mute, selected floor, tutorial,
onboarding) plus a display cache of the server profile. When a server profile
has been seen:

- The cache is signed with HMAC-SHA256 using a per-account key derived
  server-side and issued by `get_profile`. A console edit changes the JSON but
  not the signature, so the cache is discarded and refetched on load.
- `totalShardsEarned` must cover the cost of the stored upgrade levels and
  `unlockedFloor` cannot exceed the highest cleared floor + 1. Impossible
  states reset the cache.
- A failed check calls `flag_tamper`, shows a visible "SAVE INVALID" notice,
  and the server hides repeated offenders from the leaderboard. The account
  panel shows the player their own flag count and moderation state.
- Purchases made in the UI are mirrored to the server. The local copy is
  optimistic; the returned server profile replaces it. A rejected purchase
  restores the server wallet.

A signed cache is still client-side code, so a determined attacker can read the
key and re-sign. It only stops the one-line console edit; the server economy is
the actual defense.

## Guest identity

The game creates a random UUID device secret in `localStorage`
(`glint.device.secret.v1`) and sends it with every write. The server stores only
its SHA-256 hash in `profiles.device_secret_hash` /
`play_analyses.device_secret_hash`. A guest cannot touch another guest's profile,
even with a valid anonymous session. Google accounts are identified by
`auth.uid()`; the device secret is optional for them.

Signing in with Google links the same Supabase user (`linkIdentity`), so the
server profile carries over. A guest's local cache is never merged into an
account; only the server-side guest profile is kept.

## Migrations

Run in order in the Supabase SQL editor or with the CLI:

1. `supabase/migrations/001_security_core.sql`
2. `supabase/migrations/002_security_functions.sql`
3. `supabase/migrations/003_cleanup_fake_entries.sql`
4. `supabase/migrations/004_server_economy.sql`

`003` deletes the known fake `NOOB` row. It does **not** delete RAM,
MANOJREDDY, JAYESH, SAI, SIDDI, CHINTHAN, KEERTHAN or KAUSHIK. Review those rows
with the commented audit query before deciding individually. `004` imports their
previously clamped snapshot into `profiles`/`upgrades` once, preserving progress.

## Manual Cloudflare / Supabase steps

These cannot be done from this repository:

- **Supabase Auth → Rate Limits:** enable sign-in/sign-up rate limits and CAPTCHA
  (Turnstile) for anonymous and OAuth sign-in if the project plan offers it.
- **Supabase Auth → Providers:** keep Anonymous Sign-Ins enabled for guests.
- **Cloudflare Pages → Security → Rate limiting rules:** create a rule for
  `https://glint-6vy.pages.dev/*` limiting POST requests to
  `/rest/v1/rpc/*` to a sensible per-IP rate (for example 120 requests/minute),
  with a managed challenge/block action.
- **Cloudflare Pages → Settings:** confirm the `_headers` file is applied and
  remove any dashboard rule that adds `Access-Control-Allow-Origin: *`.
- **Secrets:** no `service_role` key is in the client. If one was ever pasted
  into frontend code or a public env var, rotate it in Supabase → Project
  Settings → API.
- **Dev Supabase:** set `VITE_SUPABASE_URL_DEV` and
  `VITE_SUPABASE_ANON_KEY_DEV` to a separate test project before running
  `npm run dev`; never point development at the live project.

## Automated checks

`scripts/security.ts` exercises the live economy: no-session access, direct table
reads/writes, fresh-profile creation, locked floors, forged/replayed tokens,
minimum duration, wrong device secret, client-supplied rewards, insufficient
funds, unearned skills/ultimates, removed `push_save`, and the local tamper
cross-check. Run it against a test project or production:

```bash
npm run security
```
