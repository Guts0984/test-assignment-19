#!/usr/bin/env bash
# Runs the CI steps on a clean checkout of HEAD.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
trap 'git -C "$root" worktree remove --force "$work/src" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
git -C "$root" worktree add --detach "$work/src" HEAD >/dev/null
cd "$work/src"
cp .env.example .env
docker compose up -d --wait postgres redis minio
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm verify:env
pnpm client:check
pnpm test
SEED_PROFILE=small docker compose -p messenger-ci -f docker-compose.yml config -q
echo "ci:local passed for $(git rev-parse --short HEAD)"
