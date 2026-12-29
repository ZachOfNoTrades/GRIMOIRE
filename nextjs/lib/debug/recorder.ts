import type { DebugRecord, DebugRecordPage } from "@/types/debugRecord";
import { generateUUID } from "@/lib/uuid";
import { MAX_REQUEST_BYTES, MAX_REQUEST_RECORDS } from "./recordLimits";

const SEND_MS = 10_000; // Time between two sends
const SEND_LIMIT_MS = 15_000; // Time a send may take before it counts as failed
const MAX_HELD_RECORDS = 500; // Records held between sends, past which new ones are dropped
const BATCH_BYTES = MAX_REQUEST_BYTES - 1024; // Bytes of records in one request, leaving room for the page id around them
const RECORDS_PATH = "/api/debug/records";
const STORE_PREFIX = "grimoire.debug-records."; // Start of each browser storage key, which ends in a page load's id to avoid two tabs writing one key
const STORE_KEEP_MS = 3 * 24 * 60 * 60 * 1000; // Time after which stored records are dropped unsent

let current: DebugRecordPage = { page: "", records: [] }; // This page load's records the server has not answered for, oldest first
let earlier: DebugRecordPage[] = []; // Records earlier page loads could not send
let currentView = "";
let sending: { page: DebugRecordPage; count: number } | null = null; // Page whose oldest records are being sent, and how many of them
let controller: AbortController | null = null; // Set while recording; aborting it stops the recorder's timer

export function isRecording(): boolean {
  return controller !== null;
}

// Hold a record for the next send
export function record(kind: string, fields: Record<string, unknown> = {}): void {
  if (!isRecording() || current.records.length >= MAX_HELD_RECORDS) return;
  current.records.push({ at: Date.now(), kind, view: currentView, ...fields });
}

// Name the page a path shows, leaving out the join code of a shared page, as anyone holding it can open the page
function viewOf(pathname: string): string {
  return pathname.replace(/^\/(oracle|damnation)\/[^/]+/, "/$1/[code]");
}

// Record the page a person moved to
export function recordView(pathname: string): void {
  const view = viewOf(pathname);
  if (!isRecording() || view === currentView) return;
  currentView = view;
  record("view");
}

// Count how many of the oldest records fit in one request
function countForRequest(records: DebugRecord[]): number {
  const encoder = new TextEncoder();
  let bytes = 0;
  let count = 0;
  for (const entry of records.slice(0, MAX_REQUEST_RECORDS)) {
    bytes += encoder.encode(JSON.stringify(entry)).length + 1;
    if (count > 0 && bytes > BATCH_BYTES) break;
    count++;
  }
  return count;
}

function requestBody(page: string, records: DebugRecord[]): string {
  return JSON.stringify({ page, records });
}

// Send the held records, keeping those the server did not take, and stop recording once it refuses the account
async function sendRecords(signal: AbortSignal): Promise<void> {
  if (sending) return;
  try {
    for (;;) {
      earlier = earlier.filter((page) => page.records.length > 0);
      const page = earlier[0] ?? current;
      if (page.records.length === 0) return;
      const batch = page.records.slice(0, countForRequest(page.records));
      sending = { page, count: batch.length };
      const response = await fetch(RECORDS_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: requestBody(page.page, batch),
        signal: AbortSignal.timeout(SEND_LIMIT_MS),
      });
      if (signal.aborted) return;
      if (response.redirected || response.status === 401 || response.status === 403) return stopRecorder(); // An ended session is redirected to sign in
      if (response.status >= 500) return; // Try again at the next send
      if (!response.ok) console.warn(`${batch.length} debug records were refused by '${RECORDS_PATH}' with status ${response.status}`);
      page.records.splice(0, batch.length);
    }
  } catch (error) {
    console.warn(`Debug records could not be sent to '${RECORDS_PATH}':`, error);
  } finally {
    sending = null;
  }
}

function storedKeys(): string[] {
  return Object.keys(localStorage).filter((key) => key.startsWith(STORE_PREFIX));
}

// Read a page load's stored records, or none when they are too old or cannot be read
function readStored(key: string): DebugRecord[] {
  try {
    const { savedAt, records } = JSON.parse(localStorage.getItem(key) ?? "{}");
    return Array.isArray(records) && Date.now() - savedAt < STORE_KEEP_MS ? records : [];
  } catch {
    return [];
  }
}

// Add records to a page load's stored ones, keeping the newest, and return whether the browser stored them
function storeRecords(page: string, records: DebugRecord[]): boolean {
  const key = STORE_PREFIX + page;
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), records: [...readStored(key), ...records].slice(-MAX_HELD_RECORDS) }));
    return true;
  } catch {
    return false; // Storage is full or turned off
  }
}

// Take back every page load's stored records to send them
function restoreRecords(): void {
  try {
    for (const key of storedKeys()) {
      const records = readStored(key);
      localStorage.removeItem(key);
      const page = key.slice(STORE_PREFIX.length);
      if (page === current.page) current.records.push(...records);
      else earlier.push({ page, records });
    }
  } catch {
    // Go on without them where the browser has storage turned off
  }
}

// Send what the browser lets a hidden or closing page send, and store the rest for the next page load
// NOTE: Records already being sent are left to that request
function sendBeforeLeaving(): void {
  let sentBytes = 0;
  for (const page of [...earlier, current]) {
    const left = page.records.splice(sending?.page === page ? sending.count : 0);
    while (left.length > 0 && navigator.onLine) {
      const count = countForRequest(left);
      const body = new Blob([requestBody(page.page, left.slice(0, count))], { type: "application/json" });
      if (sentBytes + body.size > MAX_REQUEST_BYTES || !navigator.sendBeacon(RECORDS_PATH, body)) break;
      sentBytes += body.size;
      left.splice(0, count);
    }
    if (left.length > 0 && !storeRecords(page.page, left)) page.records.push(...left);
  }
}

// Start recording this page load, opening with the screen it is shown on
export function startRecorder(pathname: string): void {
  if (isRecording()) return;
  controller = new AbortController();
  const { signal } = controller;
  current = { page: generateUUID(), records: [] };
  currentView = viewOf(pathname);
  record("start", {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio,
    is_touch: navigator.maxTouchPoints > 0,
    agent: navigator.userAgent.slice(0, 200),
    build: process.env.NEXT_PUBLIC_APP_COMMIT || null,
  });
  restoreRecords();
  const timer = setInterval(() => void sendRecords(signal), SEND_MS);
  signal.addEventListener("abort", () => clearInterval(timer));
  window.addEventListener("pagehide", sendBeforeLeaving, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      const isVisible = document.visibilityState === "visible";
      record("visibility", { is_visible: isVisible });
      if (isVisible) restoreRecords();
      else sendBeforeLeaving();
    },
    { signal }
  );
}

// Stop recording and drop every record not sent, stored ones included
export function stopRecorder(): void {
  controller?.abort();
  controller = null;
  current.records = [];
  earlier = [];
  try {
    for (const key of storedKeys()) localStorage.removeItem(key);
  } catch {
    // Nothing is stored where the browser has storage turned off
  }
}
