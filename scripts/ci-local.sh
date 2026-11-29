#!/usr/bin/env bash
# Runs the CI steps on a clean checkout of HEAD.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
cleanup() {
  git -C "$root" worktree remove --force "$work/src" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
git -C "$root" worktree add --detach "$work/src" HEAD >/dev/null
cd "$work/src"
cp .env.example .env
docker compose up -d --wait postgres redis minio mail
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm verify:env
pnpm client:check
pnpm test
# The whole stack on empty volumes, as a fresh machine would start it. The development
# project is stopped first: both use the same ports and network.
docker compose down >/dev/null 2>&1
export ENV_PROFILE_FILE=env/test-load.env
stack() { SEED_PROFILE=small docker compose -p messenger-ci "$@"; }
trap 'stack down -v >/dev/null 2>&1 || true; cleanup' EXIT
stack up --build -d --wait --wait-timeout 600
pnpm test:stack
pnpm test:e2e
LOAD_USERS=40 LOAD_DURATION_S=60 LOAD_MSG_RATE=20 LOAD_FLUSH_AT_S=30 pnpm load
PERF_SAMPLES=100 PERF_CONCURRENCY=1 pnpm perf
PERF_BIG_MEMBERS=1000 PERF_BIG_SENDS=40 pnpm perf big-group
pnpm verify:state
echo "ci:local passed for $(git rev-parse --short HEAD)"
