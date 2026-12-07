# GLINT

A single-file web game built with React + Vite + Tailwind, backed by Supabase for the shared floor-clears leaderboard.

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

Without these, the game still works in offline/local-board mode.

## Build

```bash
npm run build
```

Output is a single file at `dist/index.html` (via `vite-plugin-singlefile`).

## Deploy (Vercel)

1. Push this repo to GitHub.
2. Import the repo in Vercel.
3. Build command: `npm run build` · Output directory: `dist`.
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under Project → Settings → Environment Variables.
5. Redeploy.

## Supabase setup

Run `supabase/schema.sql` in your project's SQL Editor to create the `leaderboard` table, RLS policies, and RPCs (`get_board`, `claim_name`, `submit_clear`). Enable Anonymous Sign-Ins under Authentication → Providers.

## Project layout

```
src/            # React app + game engine
supabase/       # Database schema
dist/           # Build output (single index.html)
```
EOF