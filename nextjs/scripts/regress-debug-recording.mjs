#!/usr/bin/env node
// Regression check: only an account marked for debug recording is recorded, its flag is read on every request, and old recordings are deleted
// Usage: node scripts/regress-debug-recording.mjs
// NOTE: Needs no database or running server; it runs the debug routes and record store with a stand-in session and users table
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const nextjs_path = fileURLToPath(new URL('../', import.meta.url));
const data_path = mkdtempSync(join(tmpdir(), 'debug-recording-'));
const debug_path = join(data_path, 'storage', 'debug');

let failures = 0;
function Check(label, is_passing) {
  console.log(`${is_passing ? 'PASS' : 'FAIL'} ${label}`);
  if (!is_passing) failures++;
}

// Stand in for the signed-in session and the users table
let session = null;
const recorded_user_ids = new Set();
const stand_ins = {
  '@/lib/permissions': { getAuthorizedSession: async () => session },
  '@/lib/users': { isDebugRecordingUser: async (id) => recorded_user_ids.has(id) },
  'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
};

// Run a TypeScript file of the app in the temporary data folder, loading each file once unless it is taken out of loaded
const loaded = new Map();
function Load(file) {
  if (loaded.has(file)) return loaded.get(file).exports;
  const module = { exports: {} };
  loaded.set(file, module);
  const source = ts.transpileModule(readFileSync(join(nextjs_path, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const LocalRequire = (name) => {
    if (name in stand_ins) return stand_ins[name];
    if (name.startsWith('@/')) return Load(`${name.slice(2)}.ts`);
    if (name.startsWith('./')) return Load(`lib/debug/${name.slice(2)}.ts`);
    return require(name);
  };
  vm.runInThisContext(`(function (module, exports, require, process) {${source}\n})`, { filename: file })(module, module.exports, LocalRequire, { cwd: () => data_path, env: {} });
  return module.exports;
}

const { POST } = Load('app/api/debug/records/route.ts');
const { GET } = Load('app/api/debug/recording/route.ts');
const { deleteOldDebugFiles } = Load('lib/debug/recordStore.ts');
const recorder = Load('lib/debug/recorder.ts');

const page = 'page-0001';
const json_headers = { 'content-type': 'application/json' };
const Send = (body, headers = json_headers) => POST(new Request('http://localhost/api/debug/records', { method: 'POST', headers, body: JSON.stringify(body) }));
const StoredLines = () =>
  existsSync(debug_path) ? readdirSync(debug_path).flatMap((name) => readFileSync(join(debug_path, name), 'utf8').trim().split('\n')) : [];
const view = { at: 1000, kind: 'view', view: '/dashboard' };

try {
  // Send records signed out, and from an account that is not marked
  Check('records sent signed out are refused', (await Send({ page, records: [view] })).status === 401);
  Check('the flag cannot be read signed out', (await GET()).status === 401);
  session = { user: { id: 'other' } };
  recorded_user_ids.add('marked');
  Check('records from an unmarked account are refused', (await Send({ page, records: [view] })).status === 403);
  Check('an unmarked account is told not to record', (await GET()).body.is_recording === false);
  Check('nothing is stored for a refused request', StoredLines().length === 0);

  // Send records from the marked account, valid and not
  session = { user: { id: 'marked' } };
  Check('the marked account is told to record', (await GET()).body.is_recording === true);
  const answer = await Send({ page, records: [view, { kind: 'no-time' }, { at: 1, kind: 'x'.repeat(41) }, { at: 1, kind: 'long', text: 'x'.repeat(5000) }, null] });
  Check('only valid records are stored', answer.body.stored === 1 && StoredLines().length === 1);
  Check('a stored record carries its page load and account', JSON.parse(StoredLines()[0]).page === page && JSON.parse(StoredLines()[0]).user === 'marked');
  Check('a page id that is not one is refused', (await Send({ page: '../../x', records: [view] })).status === 400);
  Check('too many records are refused', (await Send({ page, records: Array(201).fill(view) })).status === 400);
  Check('a body that is not JSON is refused', (await POST(new Request('http://localhost/api/debug/records', { method: 'POST', headers: json_headers, body: '{' }))).status === 400);
  Check('a body not sent as JSON is refused', (await Send({ page, records: [view] }, { 'content-type': 'text/plain' })).status === 415);
  const Stream = (chunk_count) =>
    POST(new Request('http://localhost/api/debug/records', {
      method: 'POST',
      headers: json_headers,
      duplex: 'half',
      body: new ReadableStream({
        start(stream) {
          for (let index = 0; index < chunk_count; index++) stream.enqueue(new TextEncoder().encode(' '.repeat(1024)));
          stream.enqueue(new TextEncoder().encode(JSON.stringify({ page, records: [] })));
          stream.close();
        },
      }),
    }));
  Check('a body within the size limit is taken with no length stated', (await Stream(10)).status === 200);
  Check('a body past the size limit is refused with no length stated', (await Stream(64)).status === 413);

  // Clear the flag while the page is open
  recorded_user_ids.delete('marked');
  Check('records are refused once the flag is cleared', (await Send({ page, records: [view] })).status === 403 && StoredLines().length === 1);

  // Delete the recordings past the time they are kept, leaving newer ones and other files
  // NOTE: A folder named like an old recording stands in for a file that cannot be deleted
  const now = Date.parse('2026-01-10T12:00:00Z');
  for (const name of ['events-2026-01-05.jsonl', 'events-2026-01-08.jsonl', 'notes.txt']) writeFileSync(join(debug_path, name), '{}\n');
  mkdirSync(join(debug_path, 'events-2026-01-04.jsonl'));
  await deleteOldDebugFiles(now);
  const names = readdirSync(debug_path);
  Check('old recordings are deleted past one that cannot be', !names.includes('events-2026-01-05.jsonl'));
  Check('recent recordings and other files stay', names.includes('events-2026-01-08.jsonl') && names.includes('notes.txt'));

  // Run the recorder in a stand-in page, sending each time SendNow is called
  let SendNow;
  let status = 500;
  const sent = [];
  const beacons = [];
  const page_navigator = { maxTouchPoints: 0, userAgent: 'check', onLine: true, sendBeacon: (path, body) => beacons.push(body) > 0 };
  Object.defineProperty(globalThis, 'navigator', { value: page_navigator, configurable: true });
  globalThis.window = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844, devicePixelRatio: 2 });
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const storage_methods = {
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: Object.create(storage_methods), configurable: true });
  globalThis.setInterval = (Tick) => ((SendNow = Tick), 0);
  globalThis.fetch = async (path, { body }) => {
    sent.push(JSON.parse(body).records.map((record) => `${record.kind} ${record.view}`).join(', '));
    return { status, ok: status < 300 };
  };
  const Settle = () => new Promise((resolve) => setImmediate(resolve));
  recorder.startRecorder('/dashboard');
  recorder.recordView('/oracle/ABC123');
  SendNow();
  await Settle();
  status = 200;
  SendNow();
  await Settle();
  Check('a page change is sent without its join code', sent[0] === 'start /dashboard, view /oracle/[code]');
  Check('records the server failed to take are sent again', sent.length === 2 && sent[1] === sent[0]);
  SendNow();
  await Settle();
  Check('records the server took are not sent again', sent.length === 2);

  // Close the page online, then two pages offline, each with its own copy of the recorder
  const Leave = () => window.dispatchEvent(new Event('pagehide'));
  recorder.recordView('/closing');
  Leave();
  Check('a closing page sends its records', beacons.length === 1 && (await beacons[0].text()).includes('/closing'));
  Leave();
  Check('records a closing page sent are not sent again', beacons.length === 1 && Object.keys(localStorage).length === 0);
  page_navigator.onLine = false;
  recorder.recordView('/offline-first');
  loaded.delete('lib/debug/recorder.ts');
  const second_recorder = Load('lib/debug/recorder.ts');
  second_recorder.startRecorder('/offline-second');
  Leave();
  const stored = Object.keys(localStorage).map((key) => localStorage[key]).join();
  Check('two pages closed offline both keep their records', stored.includes('/offline-first') && stored.includes('/offline-second'));

  // Open another page back online, with one stored page past the time it is kept
  page_navigator.onLine = true;
  localStorage['grimoire.debug-records.expired-page'] = JSON.stringify({ savedAt: 0, records: [{ at: 1, kind: 'view', view: '/expired' }] });
  loaded.delete('lib/debug/recorder.ts');
  const next_recorder = Load('lib/debug/recorder.ts');
  sent.length = 0;
  next_recorder.startRecorder('/next');
  SendNow();
  await Settle();
  Check('the next page sends the stored records', ['/offline-first', '/offline-second', '/next'].every((view) => sent.join().includes(view)));
  Check('stored records past their time are dropped', !sent.join().includes('/expired') && Object.keys(localStorage).length === 0);
  next_recorder.recordView('/settings');
  localStorage['grimoire.debug-records.other-page'] = JSON.stringify({ savedAt: Date.now(), records: [] });
  status = 403;
  SendNow();
  await Settle();
  Check('a refused account stops recording and stores nothing', !next_recorder.isRecording() && Object.keys(localStorage).length === 0);
} finally {
  rmSync(data_path, { recursive: true, force: true });
}

process.exit(failures ? 1 : 0);
