# GLINT security model

The browser only ever receives the Supabase publishable/anon key. There is no
`service_role` key in the client. Every table has RLS enabled and all direct
`INSERT` / `UPDATE` / `DELETE` grants are revoked from `anon` and `authenticated`.

## Server-side RPCs

| Function | Enforces |
| --- | --- |
| `claim_name(p_name, p_device_secret)` | 3–16 uppercase letters/digits/underscore, blocked words, case-insensitive uniqueness, 5 claims/hour per account, guest device-secret hash on first write. |
| `start_run(p_floor, p_device_secret)` | `auth.uid()` identity, floor 1–200, only floor 1 or one floor beyond the server-recorded best, 30 starts/minute, returns a single-use 15-minute run token. |
| `submit_clear(p_name, p_floor, p_run_token, p_device_secret, p_stats)` | Owner + guest secret, valid unused unexpired token for the same floor, sequential floors, minimum elapsed time (3–15s by floor), sane kills/score/damage limits, 8 clears/minute, single-use token. |
| `push_save(p_name, p_save, p_device_secret)` | Owner + guest secret, rejects stale `walletUpdatedAt`, clamps shards and total earned to 1e8, cores to 1e5, `unlockedFloor` to server floor + 1, filters cleared floors, rejects out-of-range arrow/skill/ultimate levels and unknown skins. |
| `pull_save(p_name, p_device_secret)` | Owner + guest secret before returning a save. |
| `pull_my_save()` | `auth.uid()` only; returns that account's newest row. |
| `push_play_analysis(p_analysis, p_device_secret)` | Owner + guest secret, 64 KB maximum object. |
| `pull_play_analysis(p_device_secret)` | Owner + guest secret. |
| `generate_link_code(p_name, p_device_secret)` | Owner + guest secret, 16-character random code, 5-minute expiry, 5 codes/hour. |
| `claim_via_code(p_code, p_device_secret)` | 16-character code, same error for wrong/expired, single use, 5 failed/claims per hour per account. |
| `get_board()` | Public projection of name + floor only. No user ids, saves or link codes. |

All `SECURITY DEFINER` functions use `search_path = ''` and fully qualified
object names. Functions are revoked from `public` and `anon`; the player RPCs
are granted only to `authenticated`. Guests are Supabase anonymous-auth users,
so they use the `authenticated` role.

## Guest identity

The game creates a random UUID device secret in `localStorage`
(`glint.device.secret.v1`) and sends it with every guest write. The server stores
only its SHA-256 hash in `leaderboard.device_secret_hash` /
`play_analyses.device_secret_hash`. A guest cannot touch another guest's row,
even with a valid anonymous session.

Google accounts are identified by `auth.uid()`; the device secret is optional
for them.

## Migrations

Run in order in the Supabase SQL editor or with the CLI:

1. `supabase/migrations/001_security_core.sql`
2. `supabase/migrations/002_security_functions.sql`
3. `supabase/migrations/003_cleanup_fake_entries.sql`

`003` deletes the known fake `NOOB` row. It does **not** delete RAM,
MANOJREDDY, JAYESH, SAI, SIDDI, CHINTHAN, KEERTHAN or KAUSHIK. Review those rows
with the commented audit query before deciding individually.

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

`scripts/security.ts` exercises the live RPCs with no session, a guest session,
fake run tokens, floor-200 jumps, negative/huge currency, duplicate names, link
code reuse and a wrong device secret. Run it against a test project:

```bash
node --env-file=.env.local --import tsx scripts/security.ts
```
