#!/usr/bin/env bash
# Wipe the PREVIEW's local database only.
#
# `wrangler dev --local` keeps the Durable Object's SQLite file in .wrangler/.
# That database is a sandbox copy: it is not the live register, and loading a
# sample month in the preview writes only here. Over time it fills with demo
# rows, which then show up in the preview panel and look like real data.
#
# Usage: stop the preview first (the file is locked while it runs), then:
#   ./scripts/reset-local-data.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -d .wrangler ]; then
  du -sh .wrangler 2>/dev/null || true
  rm -rf .wrangler
  echo "Removed the local preview database (.wrangler)."
else
  echo "No local preview database to remove."
fi

echo
echo "The preview now starts from an empty register."
echo "The live site is a different database and is untouched by this script."
