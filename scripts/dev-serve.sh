#!/usr/bin/env bash
# Local preview for the mess tracker.
#
# Dependencies live OUTSIDE the project directory (~/.mess-deps) and are
# symlinked in as node_modules. That keeps the saved workspace at a few dozen
# files while build, test and `wrangler dev` still resolve packages normally.
# Freecode's "Linux limit" counts every file on disk, and a full install is
# ~18,000 files, so an install inside the project trips the warning.
set -euo pipefail

cd "$(dirname "$0")/.."
export BUN_INSTALL_CACHE_DIR="${BUN_INSTALL_CACHE_DIR:-/tmp/bun-cache}"

# A restart wipes ~/.ssh and .git/config (they are not on this volume), which
# has broken pushing twice. Put them back before anything else.
./scripts/git-setup.sh >/dev/null 2>&1 || true

deps="$HOME/.mess-deps"

# A real directory here (rather than our symlink) means something ran an
# install in-place; move it out so the project stays small.
if [ -d node_modules ] && [ ! -L node_modules ]; then
  mkdir -p "$deps"
  rm -rf "$deps/node_modules"
  mv node_modules "$deps/node_modules"
fi

if [ ! -e node_modules/wrangler ]; then
  mkdir -p "$deps"
  cp -f package.json bun.lock "$deps"/
  ( cd "$deps" && bun install )
  rm -rf node_modules
  ln -s "$deps/node_modules" node_modules
fi

# `wrangler dev` refuses to start when assets.directory is missing, so the
# site has to be built before the Worker can serve it.
if [ ! -f dist/index.html ]; then
  bun run build
fi

exec bunx wrangler dev --port "${PORT:-3000}" --ip 0.0.0.0 --local
