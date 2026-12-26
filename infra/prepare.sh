#!/usr/bin/env bash
set -euo pipefail

worktree="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
artifact="$worktree/infra/.lambda-build"
mkdir -p "$artifact/backend" "$artifact/shared"

for source in "$worktree"/backend/*.mjs; do
  [[ "$source" == *.test.mjs ]] || cp "$source" "$artifact/backend/"
done

for source in "$worktree"/shared/*; do
  [[ -f "$source" ]] && cp "$source" "$artifact/shared/"
done

printf 'Lambda artifact staged in %s\n' "$artifact"
