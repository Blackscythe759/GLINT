# GLINT

A 200-floor arcade game built with React + Vite + Tailwind, backed by Supabase for the shared floor-clears leaderboard.

## Run locally

```bash
npm install
npm run dev
```

Open the printed URL (default `http://localhost:5173`).

To enable the **shared** leaderboard, copy `.env.example` to `.env.local` and fill in your Supabase project values:

```bash
cp .env.example .env.local
```

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-publishable-anon-key
```

Without these, the game still works in offline/local-board mode. For local
development, prefer a separate test project via `VITE_SUPABASE_URL_DEV` and
`VITE_SUPABASE_ANON_KEY_DEV` so dev tools never touch live data.

## Build

```bash
npm run build
```

Output is `dist/` with a hashed external JS bundle, so browsers can cache the
app shell. Cloudflare Pages applies `public/_headers` (CSP, HSTS, frame denial)
and serves `public/manifest.webmanifest` for installation.

## Security

Read `SECURITY.md` before deploying. Database hardening lives in
`supabase/migrations/`; run the files in numeric order. The live security smoke
tests are in `scripts/security.ts`.

## Deploy (Cloudflare Pages)

1. Push this repo to GitHub.
2. Create a Pages project from the repo.
3. Build command: `npm run build` · Output directory: `dist`.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as production environment variables.
5. Redeploy. Pages applies `public/_headers` and the `public/` manifest/icons automatically.

## Supabase setup

Run the numbered files in `supabase/migrations/` in order (or paste
`supabase/schema.sql` for a brand-new project, then the migrations). They create
the `leaderboard`, `play_analyses`, `run_tokens` and `rate_limits` tables, RLS,
the hardened RPCs, and remove the fake `NOOB` row. Enable Anonymous Sign-Ins
under Authentication → Providers.

The owner-only `play_analyses` row stores attempt counts, clear rate, damage, boss pressure, movement, dash and skill habits, play style, and the derived threat level. The owner-only save also stores earned cores, shop purchases, upgrades, and aggregate combat stats. Without Supabase, all of these remain in local storage.

Difficulty adapts from floor 1. After each boss on floors divisible by five, the next four floors emphasize different enemy mixes. From floor 101 onward, enemy health, wave size, and boss health keep rising at a capped pace. Boss identities and attack patterns stay the same. Failed attempts ease personal threat so a hard floor remains beatable.

On sign-in or device linking, the game compares the account's owner-verified leaderboard clear with its saved profile. If the profile is behind, it restores access to the cleared floor and level 1 boss-earned skills, preserving any upgrades still present. Exact lost skill levels and purchases require an older save or database backup.

## Project layout

```
src/            # React app + game engine
supabase/       # Database schema
dist/           # Build output (single index.html)
```
EOF
