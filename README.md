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

## Deploy to Cloudflare

This project deploys as a **Cloudflare Worker with static assets** (not a
Pages project). `wrangler.jsonc` names the Worker and serves `./dist`.

### Git-connected builds (the current setup)

Cloudflare installs dependencies, then runs the **Deploy command**. It does
**not** run a build step unless one is configured — leaving that field empty
is what produced `assets.directory dist does not exist`. Use either setup:

| Setting | Value |
| --- | --- |
| Build command | `bun run build` |
| Deploy command | `npx wrangler deploy` |

Or leave the Build command empty and use:

| Setting | Value |
| --- | --- |
| Build command | *(empty)* |
| Deploy command | `node scripts/deploy.mjs` |

`scripts/deploy.mjs` builds first, checks `dist/index.html` exists, then
deploys, so a missing build can no longer reach Wrangler.

### From your own machine

```sh
bun run deploy     # build, then wrangler deploy
```

Both paths need `BUN_VERSION` = `1.4.5` only if you want to pin Bun; the
default Cloudflare image already ships a compatible version.

## Install as an app (PWA)

The site is an installable Progressive Web App with offline support.

| Platform | How to install |
| --- | --- |
| Android / Chrome | Tap **Install** in the in-app banner, or the ⋮ menu → *Install app* |
| iPhone / iPad (Safari) | Share → **Add to Home Screen** |
| Desktop Chrome / Edge | Install icon in the address bar, or the banner |

Files involved:

- `public/manifest.webmanifest` — name, icons, standalone display, shortcuts
- `public/sw.js` — precaches the app shell, serves it offline, network-first for navigations
- `scripts/generate-icons.mjs` — regenerates the icon set from one vector master
  (`node scripts/generate-icons.mjs`, needs `sharp`); output is committed

After a deploy, an open copy of the app shows **A new version is ready → Refresh**.
Bump `CACHE_VERSION` in `public/sw.js` when changing the caching strategy.

## How data is stored

Everything is saved in `localStorage` under `mess_tracker_v2` on the device that
entered it. Clearing the browser, using private mode, or switching phone loses
the register, so use **Settings → Backup & reset → Download JSON** regularly.
The same screen restores a backup file.

Because there is no backend, moving to a new device means moving the backup
file. Nothing is sent to Cloudflare or anywhere else.

## Publish the repository

The workspace where this was built has no GitHub credentials, so the initial
push happens from your machine. The remote is already set; download the source,
open a terminal in the folder, then:

```sh
git push -u origin main
```

All commits are already in the repo, so nothing needs committing first. If Git
asks for a password, use a **personal access token** with `repo` scope as the
password — GitHub no longer accepts account passwords over HTTPS.

## Automatic deploys (GitHub Actions)

`.github/workflows/deploy.yml` builds and deploys on **every push**. Pushing to
`main` updates the production site; any other branch gets its own preview URL,
so you can test before merging.

One-time setup:

1. **Create the token** — Cloudflare dashboard → My Profile → API Tokens →
   Create Token → Custom token, with permission **Account → Cloudflare Pages →
   Edit**. Copy it once.
2. **Add repo secrets** — GitHub repo → Settings → Secrets and variables →
   Actions → *Secrets*:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID` (found in the Cloudflare dashboard URL, or on the
     Workers & Pages overview)
3. **Optional project name** — add a *Variable* called
   `CLOUDFLARE_PROJECT_NAME` if you don't want the default
   `hostel-mess-tracker`.
4. **Push** — the first run creates the Pages project and deploys it.

The token is a credential: add it only in GitHub's secret settings, never in a
file in this repo.
