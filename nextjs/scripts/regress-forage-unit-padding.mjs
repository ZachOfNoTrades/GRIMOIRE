#!/usr/bin/env node
// Regression check: a nutrition row's typed value and placeholder stay clear of its unit, "kcal" included
// Usage: node scripts/regress-forage-unit-padding.mjs
// NOTE: Needs no database or browser; it runs NutritionRow from the diary page with stand-ins for React
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

// Width of one character as a share of the font size in the app's monospace font, JetBrains Mono
const CHARACTER_EM = 0.6;
const MIN_GAP_REM = 0.25;

let failures = 0;
function Check(label, is_passing, detail) {
  console.log(`${is_passing ? 'PASS' : 'FAIL'} ${label} (${detail})`);
  if (!is_passing) failures++;
}

// Take NutritionRow alone from the diary page, as the rest of the page needs its imports
const source = readFileSync(new URL('../app/modules/forage/ui/_diary.tsx', import.meta.url), 'utf8');
const source_file = ts.createSourceFile('_diary.tsx', source, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
const row_node = source_file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'NutritionRow');
if (!row_node) {
  console.log('FAIL NutritionRow is not in the diary page');
  process.exit(1);
}
const compiled_source = ts.transpileModule(row_node.getText(source_file), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
}).outputText;

// Draw a row in amount or percent mode and answer its input and unit elements
function DrawRow(unit, daily_value, mode) {
  const module = { exports: {} };
  vm.runInNewContext(compiled_source, {
    module,
    exports: module.exports,
    useState: (initial) => [initial === 'amount' ? mode : initial, () => {}],
    selectOnFocus: () => {},
    React: { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) },
  });
  const elements = [];
  const Collect = (element) => {
    if (!element || typeof element !== 'object') return;
    elements.push(element);
    element.children?.flat().forEach(Collect);
  };
  Collect(module.exports.NutritionRow({ id: 'row', label: 'Row', unit, value: '', onChange: () => {}, dailyValue: daily_value }));
  return {
    input: elements.find((element) => element.type === 'input'),
    unit_element: elements.find((element) => element.type === 'button' || element.type === 'span'),
  };
}

// Read a length in rem, or the larger one of a max() of lengths
const Rem = (length) => Math.max(...[...String(length).matchAll(/([\d.]+)rem/g)].map((match) => Number(match[1])));

// Confirm every unit's text starts past the input's right padding, with and without the %DV toggle
for (const unit of ['g', 'mg', 'mcg', 'kcal']) {
  for (const [daily_value, mode] of [[null, 'amount'], [100, 'amount'], [100, 'percent']]) {
    const { input, unit_element } = DrawRow(unit, daily_value, mode);
    const padding = Rem(input.props.style.paddingRight);
    const style = unit_element.props.style;
    const inner_padding = style.padding ? Rem(style.padding.split(' ')[1]) : 0;
    const text = String(unit_element.children.flat()[0]);
    const text_edge = Rem(style.right) + inner_padding + text.length * CHARACTER_EM * Rem(style.fontSize);
    const gap = padding - text_edge;
    const row_name = `${unit} row ${daily_value === null ? 'without a toggle' : `showing "${text}"`}`;
    Check(`${row_name} keeps a gap before its unit`, gap >= MIN_GAP_REM - 1e-9, `${gap.toFixed(2)}rem`);

    // Confirm the short units keep the field's usual padding
    if (unit === 'g' || unit === 'mg') Check(`${row_name} keeps the usual padding`, padding === 2.25, `${padding}rem`);
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('All checks passed');
