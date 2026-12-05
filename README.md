# Hostel Mess & Meal Tracker

A colourful, offline-friendly register for a hostel mess: log the four daily
sittings, book kitchen expenses, and close the month with a printable bill.

Built with React + TypeScript on Vite, styled with Tailwind CSS v4 in a
Material 3 / Flutter-inspired theme. All data lives in the browser's
`localStorage` — there is no server and no account.

## Run locally

Requires [Bun](https://bun.sh) 1.4.5 (pinned in `package.json`).

```sh
bun install
bun run dev        # http://localhost:5173
```

| Script | What it does |
| --- | --- |
| `bun run dev` | Dev server with hot reload |
| `bun run build` | Type-check, then build to `dist/` |
| `bun run preview` | Serve the production build |
| `bun run test` | Behaviour tests (happy-dom), writes `test-results/junit.xml` |
| `bun run lint` | Lint with the Vite+ Oxlint rules |

## Deploy to Cloudflare Pages

The site is a static single-page app, so `dist/` is all that ships.

**If you connect a Git repository**, use these Pages settings:

| Setting | Value |
| --- | --- |
| Framework preset | None (or Vite) |
| Build command | `bun run build` |
| Output directory | `dist` |
| Environment variable | `BUN_VERSION` = `1.4.5` |

`BUN_VERSION` matches the pinned `packageManager` field. Do not use `latest` —
Cloudflare's installer can fail with a 403 when resolving it.

**If you deploy straight from your machine**, build and upload the output:

```sh
bun run build
bunx wrangler pages deploy dist --project-name hostel-mess-tracker
```

## How data is stored

Everything is saved in `localStorage` under `mess_tracker_v2` on the device that
entered it. Clearing the browser, using private mode, or switching phone loses
the register, so use **Settings → Backup & reset → Download JSON** regularly.
The same screen restores a backup file.

Because there is no backend, moving to a new device means moving the backup
file. Nothing is sent to Cloudflare or anywhere else.

## Publish the repository

The workspace where this was built has no GitHub credentials, so the initial
push happens from your machine. Download the source, then:

```sh
git remote add origin https://github.com/<your-username>/hostel-mess-tracker.git
git push -u origin main
```

Both commits are already in the repo, so nothing needs committing first.
