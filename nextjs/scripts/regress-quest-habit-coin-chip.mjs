#!/usr/bin/env node
// Regression check: a habit row on the Quest home page shows its coin chip only when the habit allows a positive tap
// Usage: node scripts/regress-quest-habit-coin-chip.mjs
// NOTE: Needs no database or browser; it reads the page's source, as the page needs a signed-in user and live data
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const nextjs_path = fileURLToPath(new URL('../', import.meta.url));

let failures = 0;
const Check = (label, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) failures++;
};

// Find the habit row's coin chip and the code just before it
const page_source = readFileSync(join(nextjs_path, 'app/modules/quest/ui/home/page.tsx'), 'utf8');
const chip_index = page_source.indexOf('data-habit-reward');
Check('the habit row has a coin chip', chip_index !== -1);
const before_chip = page_source.slice(Math.max(0, chip_index - 400), chip_index);

// Confirm the chip renders only behind the habit's allow_positive flag
const guarded_chip_match = /\{h\.allow_positive && \(\s*<span\s*$/.exec(before_chip);
Check('the coin chip renders only when the habit allows a positive tap', guarded_chip_match !== null);

// Confirm the reward tap stays on every row, disabled when the habit allows no positive tap
const is_reward_tap_kept = /<button\s+onClick=\{\(\) => tapHabit\(h\.id, "positive"\)\}\s+disabled=\{!h\.allow_positive\}/.test(page_source.slice(chip_index));
Check('the reward tap stays on the row, disabled for a damage-only habit', is_reward_tap_kept);

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('All checks passed');
