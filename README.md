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
`supabase/migrations/`; run the files in numeric order. Verification commands:

```bash
npm run security     # live RPC/cheat checks
npm run test:tamper  # headless localStorage edit + reset check
npm run test:e2e     # start_run -> finish_run -> buy_upgrade through the client
```

## Deploy (Cloudflare Pages)

1. Push this repo to GitHub.
2. Create a Pages project from the repo.
3. Build command: `npm run build` · Output directory: `dist`.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as production environment variables.
5. Redeploy. Pages applies `public/_headers` and the `public/` manifest/icons automatically.

## Supabase setup

Run the numbered files in `supabase/migrations/` in order (or paste
`supabase/schema.sql` for a brand-new project, then the migrations). They create
the `leaderboard`, `profiles`, `upgrades`, `runs`, `play_analyses`,
`run_tokens` and `rate_limits` tables, RLS, the hardened RPCs, and remove the
fake `NOOB` row. Migration `004` makes the server the only writer of shards,
upgrades, unlocks and scores: there is no `push_save` or `submit_clear` any
more. Enable Anonymous Sign-Ins under Authentication → Providers.

The owner-only `play_analyses` row stores attempt counts, clear rate, damage, boss pressure, movement, dash and skill habits, play style, and the derived threat level. The owner-only save also stores earned cores, shop purchases, upgrades, and aggregate combat stats. Without Supabase, all of these remain in local storage.

Difficulty adapts from floor 1. After each boss on floors divisible by five, the next four floors emphasize different enemy mixes. From floor 101 onward, enemy health, wave size, and boss health keep rising at a capped pace. Boss identities and attack patterns stay the same. Failed attempts ease personal threat so a hard floor remains beatable.

On sign-in or device linking, the server profile is the only source of truth for shards, upgrades, unlocks and scores. The browser keeps a signed display cache; editing it in the console fails the HMAC check, is reset, and is reported with `flag_tamper`. Local purchases are optimistic only: the server re-checks the cost and returns the authoritative profile.

## Project layout

```
src/            # React app + game engine
supabase/       # Database schema
dist/           # Build output (hashed JS/CSS assets + index.html)
```
EOF
