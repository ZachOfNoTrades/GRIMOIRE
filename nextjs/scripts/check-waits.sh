#!/usr/bin/env bash
# Refuse a check script that waits for network idle or a fixed time, which fails at random on a slow or busy runner
# Usage: nextjs/scripts/check-waits.sh
# NOTE: scripts/wait-for.mjs holds the shared waits, and is the one file allowed a timer
set -euo pipefail

cd "$(dirname "$0")"
pattern='networkidle|waitForTimeout\(|setTimeout\(\s*(r|res|resolve)\s*,|new Promise\([^)]*=>\s*setTimeout\(|\bawait\s+(wait|sleep|delay)\('
if grep -nE "$pattern" ./*.mjs | grep -v '^\./wait-for\.mjs:'; then
  echo "nextjs/scripts: wait for an element, a response or another condition, as scripts/wait-for.mjs does, never for network idle or a fixed time" >&2
  exit 1
fi
echo "check-waits: no network idle or fixed time waits"
