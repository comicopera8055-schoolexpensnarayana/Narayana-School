#!/usr/bin/env bash
# Restores git identity and the deployment remote from files that survive a
# sandbox restart.
#
# Why this exists: the project directory is a virtiofs volume, but ~/.ssh and
# /tmp are on the container's throwaway layer. /tmp/freecode-changes.git (the
# platform's change tracker) also forgets .git/config and .git/logs, which is
# why "origin" and the commit identity vanish while commits and refs remain.
#
# The deploy key lives in .freecode/private/ — gitignored (this repo is public)
# but kept by the volume, the same way the platform's own .freecode/preview.sh
# survives. This script itself is tracked in Git.
set -euo pipefail
cd "$(dirname "$0")/.."

key="$(pwd)/.freecode/private/mess_deploy"
if [ ! -f "$key" ]; then
  echo "git-setup: no key at $key — add the deploy key again" >&2
  exit 1
fi
chmod 600 "$key" 2>/dev/null || true

mkdir -p "$HOME/.ssh"
chmod 700 "$HOME/.ssh"
cp -f "$key" "$HOME/.ssh/mess_deploy"
cp -f "$key.pub" "$HOME/.ssh/mess_deploy.pub" 2>/dev/null || true
chmod 600 "$HOME/.ssh/mess_deploy"
cat > "$HOME/.ssh/config" <<SSH
Host github.com
  IdentityFile ~/.ssh/mess_deploy
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
SSH
chmod 600 "$HOME/.ssh/config"

git config user.name "comicopera8055-schoolexpensnarayana"
git config user.email "365104096+comicopera8055-schoolexpensnarayana@users.noreply.github.com"

remote="git@github.com:comicopera8055-schoolexpensnarayana/Narayana-School.git"
if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "$remote"
else
  git remote add origin "$remote"
fi

echo "git-setup: ready to push"
