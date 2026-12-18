#!/usr/bin/env node
// Regression check: the navbar hidden by scrolling on one page shows again on the next one
// Usage: node scripts/regress-navbar-route-change.mjs
// NOTE: Needs no database or browser; it runs components/Navbar.tsx with stand-ins for React and its imports
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

let failures = 0;
function Check(label, is_passing) {
  console.log(`${is_passing ? 'PASS' : 'FAIL'} ${label}`);
  if (!is_passing) failures++;
}

// Stand in for React's state, ref, and effect hooks, keeping each by its call order
const hooks = [];
let hook_index = 0;
let pending_effects = [];
const react = {
  useState: (initial) => {
    const index = hook_index++;
    if (!(index in hooks)) hooks[index] = initial;
    return [hooks[index], (value) => { hooks[index] = value; }];
  },
  useRef: (initial) => {
    const index = hook_index++;
    if (!(index in hooks)) hooks[index] = { current: initial };
    return hooks[index];
  },
  useEffect: (effect, dependencies) => {
    const index = hook_index++;
    const is_changed = !(index in hooks) || dependencies.some((value, i) => value !== hooks[index][i]);
    hooks[index] = dependencies;
    if (is_changed) pending_effects.push(effect);
  },
};

// Stand in for the page: the current path, the clock, and the document's scroll listener
let pathname = '/modules/quest/ui/settings';
let now = 0;
let scroll_listener = null;
const window_stub = { scrollY: 0, innerHeight: 700 };
const document_stub = {
  documentElement: { scrollHeight: 3000 },
  body: {},
  addEventListener: (type, listener) => { scroll_listener = listener; },
  removeEventListener: () => {},
};

// Run the navbar's TypeScript with React and the current path stood in for, and every other import left empty
const source = readFileSync(new URL('../components/Navbar.tsx', import.meta.url), 'utf8');
const compiled_source = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React },
}).outputText;
const module = { exports: {} };
const empty_import = new Proxy({}, { get: () => () => null });
vm.runInNewContext(compiled_source, {
  module,
  exports: module.exports,
  require: (name) => (name === 'react' ? react : name === 'next/navigation' ? { usePathname: () => pathname } : empty_import),
  React: { createElement: (type, props) => ({ type, props }) },
  window: window_stub,
  document: document_stub,
  HTMLElement: class {},
  performance: { now: () => now },
});

// Draw the navbar, run its effects, and answer the top margin it draws with
function Draw() {
  hook_index = 0;
  pending_effects = [];
  const nav = module.exports.default({});
  if (nav.props.ref && !nav.props.ref.current) nav.props.ref.current = { offsetHeight: 60 };
  for (const effect of pending_effects) effect();
  return nav.props.style.marginTop;
}

// Scroll the window to a position once the settle window has passed
function ScrollTo(position) {
  now += 1000;
  window_stub.scrollY = position;
  scroll_listener({ target: document_stub });
}

Draw();
Draw();
ScrollTo(0);
ScrollTo(100);
Check('scrolling down hides the navbar', Draw() === -60);

pathname = '/modules/quest/ui/home';
Draw();
Check('the navbar shows again on the next page', Draw() === 0);

// Confirm the new page's first scroll, such as a restored position, leaves the navbar shown
ScrollTo(100);
Check('a restored scroll position leaves the navbar shown', Draw() === 0);

// Confirm scrolling down hides the navbar on the new page
ScrollTo(200);
Check('scrolling down still hides the navbar on the new page', Draw() === -60);

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('All checks passed');
