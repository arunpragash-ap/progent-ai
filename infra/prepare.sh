#!/usr/bin/env bash
set -euo pipefail

worktree="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
artifact="$worktree/infra/.lambda-build"
mkdir -p "$artifact/backend" "$artifact/shared"

for source in "$worktree"/backend/*.mjs; do
  [[ "$source" == *.test.mjs ]] || cp "$source" "$artifact/backend/"
done

cp -R "$worktree/shared/." "$artifact/shared/"

printf 'Lambda artifact staged in %s\n' "$artifact"
