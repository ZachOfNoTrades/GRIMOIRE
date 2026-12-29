import { deleteOldDebugFiles } from "./recordStore";

const TICK_MS = 60 * 60 * 1000;

type GlobalWithScheduler = typeof globalThis & {
  __debugRetentionHandle?: NodeJS.Timeout; // On globalThis to avoid a hot reload starting a second timer
};

async function tick(): Promise<void> {
  try {
    await deleteOldDebugFiles();
  } catch (error) {
    console.error("[debug] old recordings could not be deleted:", error);
  }
}

// Delete old debug recordings at startup and every hour
export function startDebugRetentionScheduler(): void {
  const globalScheduler = globalThis as GlobalWithScheduler;
  if (globalScheduler.__debugRetentionHandle) return;
  void tick();
  globalScheduler.__debugRetentionHandle = setInterval(() => void tick(), TICK_MS);
  globalScheduler.__debugRetentionHandle.unref?.();
}
