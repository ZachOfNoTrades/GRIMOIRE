import { promises as fs } from "fs";
import path from "path";
import { MAX_KIND_CHARS, MAX_RECORD_CHARS } from "./recordLimits";

const DEBUG_ROOT = path.join(process.cwd(), "storage", "debug");
const MAX_DAY_BYTES = 20 * 1024 * 1024; // Size past which a day's file takes no more records
const RECORD_KEEP_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECORD_FILE_PATTERN = /^events-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const PAGE_ID_PATTERN = /^[0-9a-zA-Z-]{8,40}$/;

export class DebugStorageFullError extends Error {}

export function isPageId(value: unknown): value is string {
  return typeof value === "string" && PAGE_ID_PATTERN.test(value);
}

// Turn a sent record into the line to store, or null when it is not a valid record
function toRecordLine(record: unknown, user: string, page: string): string | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const { kind, at } = record as { kind?: unknown; at?: unknown };
  if (typeof kind !== "string" || !kind || kind.length > MAX_KIND_CHARS || !Number.isFinite(at)) return null;
  const line = JSON.stringify({ ...record, user, page });
  return line.length <= MAX_RECORD_CHARS ? line : null;
}

// Add an account's valid records of a page load to today's file, by UTC date, and return how many were stored
export async function appendDebugRecords(user: string, page: string, records: unknown[]): Promise<number> {
  const lines = records.map((record) => toRecordLine(record, user, page)).filter((line) => line !== null);
  if (lines.length === 0) return 0;

  const file = path.join(DEBUG_ROOT, `events-${new Date().toISOString().slice(0, 10)}.jsonl`);
  const size = await fs.stat(file).then((stat) => stat.size, () => 0);
  if (size >= MAX_DAY_BYTES) throw new DebugStorageFullError(`Debug records file '${file}' is full`);

  await fs.mkdir(DEBUG_ROOT, { recursive: true, mode: 0o700 });
  await fs.appendFile(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  return lines.length;
}

// Delete debug recordings past the time they are kept
export async function deleteOldDebugFiles(now = Date.now()): Promise<void> {
  const names = await fs.readdir(DEBUG_ROOT).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return []; // Nothing has been recorded
    throw error;
  });
  for (const name of names) {
    const day = RECORD_FILE_PATTERN.exec(name)?.[1];
    if (!day || now - Date.parse(`${day}T00:00:00Z`) < (RECORD_KEEP_DAYS + 1) * DAY_MS) continue;
    try {
      await fs.unlink(path.join(DEBUG_ROOT, name));
    } catch (error) {
      console.error(`[debug] '${name}' could not be deleted:`, error);
    }
  }
}
