#!/usr/bin/env bash
# Fails when regenerating the API client changed or added files.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
changes=$(git status --porcelain -- apps/web/src/shared/api/generated | grep -v '^[AMR] ' || true)
if [ -n "$changes" ]; then
  echo "The generated API client differs from the OpenAPI schema. Run 'pnpm client:generate':"
  echo "$changes"
  git --no-pager diff --stat -- apps/web/src/shared/api/generated
  exit 1
fi
echo "API client is up to date"
