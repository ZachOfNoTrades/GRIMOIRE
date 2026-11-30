#!/usr/bin/env node
// Regression check: the GitHub check workflow runs every Node script the pre-commit checks run
// Usage: node scripts/regress-ci-runs-precommit-checks.mjs
import { readFileSync } from 'node:fs';

const precommit_checks = readFileSync(new URL('../../.precommit/checks', import.meta.url), 'utf8');
const check_workflow = readFileSync(new URL('../../.github/workflows/check.yml', import.meta.url), 'utf8');
const workflow_commands = new Set(check_workflow.split('\n').map((line) => line.match(/^\s*- run: (.+)$/)?.[1]?.trim()).filter(Boolean));

// Compare each `cd nextjs && node ...` check with the workflow steps, which run inside nextjs
let failures = 0;
let compared = 0;
for (const line of precommit_checks.split('\n')) {
  const command = line.match(/^cd nextjs && (node .+)$/)?.[1]?.trim();
  if (!command) continue;
  compared++;
  const ok = workflow_commands.has(command);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${command}${ok ? '' : ' (missing from .github/workflows/check.yml)'}`);
  if (!ok) failures++;
}

// Fail when no check was compared, to avoid passing on a .precommit/checks this script cannot read
if (compared === 0) {
  console.log('FAIL no `cd nextjs && node` checks found in .precommit/checks');
  failures++;
}

process.exit(failures ? 1 : 0);
