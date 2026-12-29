#!/usr/bin/env node
// Regression check: a Golem set suggests the weight and RPE the nearest completed set before it holds, after an edit too
// Usage: node scripts/regress-golem-carried-targets.mjs
// NOTE: Needs no database or running server; it runs the carry function and reads the set tab's source
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

let failures = 0;
function Check(label, actual, expected) {
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` (got ${actual}, expected ${expected})`}`);
  if (!ok) failures++;
}

// Transpile the carry module and run it
const carry_source = readFileSync(new URL('../app/modules/golem/lib/carriedTargets.ts', import.meta.url), 'utf8');
const compiled_source = ts.transpileModule(carry_source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const carry_module = { exports: {} };
vm.runInNewContext(compiled_source, { module: carry_module, exports: carry_module.exports, require });
const { getCarriedValue, CarriedField } = carry_module.exports;

// Build working sets numbered from 1
function BuildTargets(field, values) {
  return values.map((value, index) => ({ set_number: index + 1, is_warmup: false, weight: 0, rpe: null, [field]: value }));
}

// Build logged sets, where null is a set not completed yet
function BuildLogged(field, values) {
  return values.map((value, index) => ({ set_number: index + 1, is_warmup: false, weight: 0, rpe: null, is_completed: value !== null, ...(value !== null && { [field]: value }) }));
}

// Read what the last set suggests in place of its prescription
function CarryToLast(field, prescribed, logged_sets) {
  const targets = BuildTargets(field, prescribed);
  return getCarriedValue(targets[targets.length - 1], targets, logged_sets, field);
}

for (const [field, planned, first, edited] of [[CarriedField.Rpe, 6, 6.5, 7], [CarriedField.Weight, 35, 40, 45]]) {
  const plan = [planned, planned, planned];
  const logged = BuildLogged(field, [first, first, null]);
  Check(`${field}: a completed set carries onto the next`, CarryToLast(field, plan, logged), first);
  logged[1][field] = edited;
  Check(`${field}: editing a completed set updates the next`, CarryToLast(field, plan, logged), edited);
  logged[0][field] = planned;
  Check(`${field}: editing an earlier set leaves the nearest one in charge`, CarryToLast(field, plan, logged), edited);
  logged[1][field] = planned;
  Check(`${field}: editing back to the plan drops the carry`, CarryToLast(field, plan, logged), null);
  Check(`${field}: marking a set incomplete falls back to the one before`, CarryToLast(field, plan, BuildLogged(field, [first, null, null])), first);
  const cleared = BuildLogged(field, [first, edited, null]);
  Object.assign(cleared[1], { weight: 0, rpe: null, is_completed: false });
  Check(`${field}: clearing a set falls back to the one before`, CarryToLast(field, plan, cleared), first);
  Check(`${field}: a back-off set keeps its own target`, CarryToLast(field, [planned, planned, planned - 1], BuildLogged(field, [first, first, null])), null);
  Check(`${field}: nothing completed carries nothing`, CarryToLast(field, plan, BuildLogged(field, [null, null, null])), null);
}
Check('weight: a set logged without a weight is passed over', CarryToLast(CarriedField.Weight, [35, 35, 35], BuildLogged(CarriedField.Weight, [40, 0, null])), 40);
Check('rpe: sets with no planned RPE take the logged one', CarryToLast(CarriedField.Rpe, [null, null], BuildLogged(CarriedField.Rpe, [8, null])), 8);

// Confirm a completed set added beyond the plan, which has no target after a reload, carries onto the next added set
const added_targets = BuildTargets(CarriedField.Rpe, [6, 6, 6]).filter((target) => target.set_number !== 2);
Check('rpe: a completed set with no target carries onto the next', getCarriedValue(added_targets[1], added_targets, BuildLogged(CarriedField.Rpe, [6.5, 8, null]), CarriedField.Rpe), 8);

// Confirm a warmup set never carries onto a working set
const warmup_logged = [{ ...BuildLogged(CarriedField.Rpe, [9])[0], is_warmup: true }];
Check('rpe: a warmup set does not carry onto working sets', CarryToLast(CarriedField.Rpe, [6, 6], warmup_logged), null);

// Confirm the set tab works out each suggestion as it draws
const set_tab = readFileSync(new URL('../app/modules/golem/ui/session/[id]/SetTab.tsx', import.meta.url), 'utf8');
Check('the weight box draws the carried weight', /const carried = getCarriedWeight\(targetSet\)/.test(set_tab), true);
Check('the RPE box draws the carried RPE', /const carriedRpe = getCarriedRpe\(targetSet\)/.test(set_tab), true);
Check('completing a set logs the carried weight', set_tab.includes('getCarriedWeight(targetSetData) ?? targetSetData.weight'), true);
Check('completing a set logs the carried RPE', set_tab.includes('getCarriedRpe(targetSetData) ?? targetSetData.rpe'), true);

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('All checks passed');
