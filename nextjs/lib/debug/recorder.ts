import type { DebugRecord } from "@/types/debugRecord";
import { generateUUID } from "@/lib/uuid";
import { MAX_REQUEST_BYTES, MAX_REQUEST_RECORDS } from "./recordLimits";

const SEND_MS = 10_000; // Time between two sends
const SEND_LIMIT_MS = 15_000; // Time a send may take before it counts as failed
const MAX_HELD_RECORDS = 500; // Records held between sends, past which new ones are dropped
const BATCH_BYTES = MAX_REQUEST_BYTES - 1024; // Bytes of records in one request, leaving room for the page id around them
const RECORDS_PATH = "/api/debug/records";

let pageId = "";
let heldRecords: DebugRecord[] = []; // Records the server has not answered for, oldest first
let currentView = "";
let isSending = false;
let controller: AbortController | null = null; // Set while recording; aborting it stops the recorder's timer

export function isRecording(): boolean {
  return controller !== null;
}

// Hold a record for the next send
export function record(kind: string, fields: Record<string, unknown> = {}): void {
  if (!isRecording() || heldRecords.length >= MAX_HELD_RECORDS) return;
  heldRecords.push({ at: Date.now(), kind, view: currentView, ...fields });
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

// Send the held records, keeping those the server did not take, and stop recording once it refuses the account
async function sendRecords(signal: AbortSignal): Promise<void> {
  if (isSending) return;
  isSending = true;
  try {
    while (heldRecords.length > 0) {
      const batch = heldRecords.slice(0, countForRequest(heldRecords));
      const response = await fetch(RECORDS_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page: pageId, records: batch }),
        signal: AbortSignal.timeout(SEND_LIMIT_MS),
      });
      if (signal.aborted) return;
      if (response.redirected || response.status === 401 || response.status === 403) return stopRecorder(); // An ended session is redirected to sign in
      if (response.status >= 500) return; // Try again at the next send
      heldRecords.splice(0, batch.length);
    }
  } catch (error) {
    console.warn(`Debug records could not be sent to '${RECORDS_PATH}':`, error);
  } finally {
    isSending = false;
  }
}

// Start recording this page load, opening with the screen it is shown on
export function startRecorder(pathname: string): void {
  if (isRecording()) return;
  controller = new AbortController();
  const { signal } = controller;
  pageId = generateUUID();
  currentView = viewOf(pathname);
  record("start", {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio,
    is_touch: navigator.maxTouchPoints > 0,
    agent: navigator.userAgent.slice(0, 200),
    build: process.env.NEXT_PUBLIC_APP_COMMIT || null,
  });
  const timer = setInterval(() => void sendRecords(signal), SEND_MS);
  signal.addEventListener("abort", () => clearInterval(timer));
}

// Stop recording and drop every record not sent
export function stopRecorder(): void {
  controller?.abort();
  controller = null;
  heldRecords = [];
}
