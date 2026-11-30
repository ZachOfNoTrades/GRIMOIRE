#!/usr/bin/env node
// Regression check: a habit tap moves the balance on the Quest home page by the same coins the server saves, the reward chip shows and the habit modal offers
// Usage: node scripts/regress-quest-habit-tap-coins.mjs
// NOTE: Needs no database or running server; it loads lib/habitFunctions.ts with stand-in settings and a stand-in connection pool
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const quest_path = fileURLToPath(new URL('../app/modules/quest/', import.meta.url));

let failures = 0;
const Check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
};

// Answer settings with a reward factor and coin damage that differ for every difficulty
const FACTORS = { easy: 0.3, medium: 0.6, hard: 1.2, max: 2.4 };
const COIN_DAMAGE = { easy: 0.1, medium: 0.2, hard: 0.4, max: 0.8 };
let stored_habit = null;
const ledger_deltas = [];
const FakePool = {
  request() {
    const inputs = {};
    const request = {
      input(name, _type, value) { inputs[name] = value; return request; },
      async query(text) {
        if (/FROM quest_habits/.test(text)) return { recordset: [stored_habit] };
        if (/INSERT INTO quest_ledger/.test(text)) ledger_deltas.push(inputs.delta);
        return { recordset: [], rowsAffected: [1] };
      },
    };
    return request;
  },
};
const STUBS = {
  mssql: { default: { UniqueIdentifier: 'id', Decimal: () => 'decimal', NVarChar: () => 'text' } },
  './db': { getQuestConnection: async () => FakePool },
  './settingsFunctions': {
    getFactors: async () => FACTORS,
    getCoinDamage: async () => COIN_DAMAGE,
    getHealthDamage: async () => ({ easy: 0, medium: 0, hard: 0, max: 0 }),
  },
  './userStateFunctions': { applyDamage: async () => null },
};

// Compile a quest module to CommonJS and run it, resolving its relative imports the same way
const loaded_modules = new Map();
function LoadQuestModule(relative_path) {
  if (loaded_modules.has(relative_path)) return loaded_modules.get(relative_path).exports;
  const source = readFileSync(`${quest_path}${relative_path}.ts`, 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const module = { exports: {} };
  loaded_modules.set(relative_path, module);
  const folder = relative_path.split('/').slice(0, -1);
  const LocalRequire = (name) => {
    if (relative_path.startsWith('lib/') && STUBS[name]) return STUBS[name];
    const parts = [...folder];
    for (const part of name.split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return LoadQuestModule(parts.join('/'));
  };
  vm.runInNewContext(outputText, { module, exports: module.exports, require: LocalRequire });
  return module.exports;
}

const { difficultyRewardCoins, habitRewardCoins, habitDamageCoins } = LoadQuestModule('types/habit');
const { tapHabit } = LoadQuestModule('lib/habitFunctions');

// Check the server saves what the helpers give, for a habit with and without a manual reward override
const BASE_HABIT = { id: 'h1', user_id: 'u1', title: 'Walk', difficulty: 'hard', allow_positive: true, allow_negative: true, ts_created: new Date(0) };
for (const manual_reward_override of [null, 5]) {
  const habit = { ...BASE_HABIT, manual_reward_override };
  stored_habit = habit;
  ledger_deltas.length = 0;
  await tapHabit('u1', 'h1', 'positive');
  await tapHabit('u1', 'h1', 'negative');
  const label = manual_reward_override == null ? 'no override' : 'override';
  Check(`Reward tap, ${label}: server saves the helper's coins`, ledger_deltas[0], habitRewardCoins(habit, FACTORS));
  Check(`Damage tap, ${label}: server saves the helper's coins`, ledger_deltas[1], -habitDamageCoins(habit, COIN_DAMAGE));
}
Check('Reward tap with no override pays the reward factor', habitRewardCoins({ ...BASE_HABIT, manual_reward_override: null }, FACTORS), 1.2);
Check('Reward tap with an override pays the override', habitRewardCoins({ ...BASE_HABIT, manual_reward_override: 5 }, FACTORS), 5);
Check('Reward tap with no override pays what the difficulty offers', habitRewardCoins({ ...BASE_HABIT, manual_reward_override: null }, FACTORS), difficultyRewardCoins('hard', FACTORS));
Check('Damage tap takes the coin damage', habitDamageCoins({ ...BASE_HABIT, manual_reward_override: 5 }, COIN_DAMAGE), 0.4);

// Check the home page's instant balance update and reward chip use the same helpers, not the daily reward formula
const page_source = readFileSync(`${quest_path}ui/home/page.tsx`, 'utf8');
const tap_handler = page_source.slice(page_source.indexOf('async function tapHabit('), page_source.indexOf('/modules/quest/api/habits/${id}/tap'));
Check('page Reward tap adds habitRewardCoins', tap_handler.includes('setBalance((b) => b + habitRewardCoins(h, factors))'), true);
Check('page Damage tap takes habitDamageCoins', tap_handler.includes('setBalance((b) => b - habitDamageCoins(h, coinDamage))'), true);
Check('page tap does not use computedReward', tap_handler.includes('computedReward'), false);
const reward_chip = page_source.slice(page_source.indexOf('data-habit-reward'), page_source.indexOf('REWARD TAP'));
Check('reward chip shows habitRewardCoins', reward_chip.includes('habitRewardCoins(h, factors)'), true);

// Check the habit modal's difficulty picker and override starting value offer what a Reward tap pays, not the daily reward formula
const habit_modal = page_source.slice(page_source.indexOf('{/* DIFFICULTY */}', page_source.indexOf('habitTitle')), page_source.indexOf('{/* OVERRIDE INPUT'));
Check('habit modal picker shows difficultyRewardCoins', habit_modal.includes('{difficultyRewardCoins(d, factors).toFixed(2)}'), true);
Check('habit modal override starts at difficultyRewardCoins', habit_modal.includes('difficultyRewardCoins(habitDifficulty, factors).toFixed(2)'), true);
Check('habit modal does not use computedReward', habit_modal.includes('computedReward'), false);

process.exit(failures ? 1 : 0);
