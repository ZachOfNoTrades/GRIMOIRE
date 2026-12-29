"use client";

import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Recorder = typeof import("@/lib/debug/recorder");

const READ_ATTEMPTS = 3;
const READ_RETRY_MS = 5_000;
const READ_LIMIT_MS = 10_000;

// Ask the server whether the signed-in account is recorded, trying again when the request fails
async function readIsRecording(): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch("/api/debug/recording", { signal: AbortSignal.timeout(READ_LIMIT_MS) });
      if (response.ok) return (await response.json()).is_recording === true;
      if (response.status < 500) return false;
    } catch (error) {
      if (attempt === READ_ATTEMPTS) console.warn("The debug recording flag could not be read:", error);
    }
    if (attempt === READ_ATTEMPTS) return false;
    await new Promise((resolve) => setTimeout(resolve, READ_RETRY_MS));
  }
}

// Record how an account marked for debug recording uses the app
// NOTE: The recorder's code is loaded only for a marked account
export default function DebugRecorder() {
  const pathname = usePathname() ?? "/";
  const { data: session } = useSession();
  const userId = session?.user.id ?? null;
  const pathnameRef = useRef(pathname);

  // STATE
  const [recorder, setRecorder] = useState<Recorder | null>(null);

  // Start recording once the server says the account is marked, and stop when the account changes
  useEffect(() => {
    if (!userId) return;
    let isCanceled = false;
    let started: Recorder | null = null;

    (async () => {
      try {
        if (!(await readIsRecording()) || isCanceled) return;
        const loaded = await import("@/lib/debug/recorder");
        if (isCanceled) return;
        loaded.startRecorder(pathnameRef.current);
        started = loaded;
        setRecorder(loaded);
      } catch (error) {
        console.warn("The debug recorder could not be loaded:", error);
      }
    })();

    return () => {
      isCanceled = true;
      started?.stopRecorder();
      setRecorder(null);
    };
  }, [userId]);

  // Record each page change
  useEffect(() => {
    pathnameRef.current = pathname;
    recorder?.recordView(pathname);
  }, [pathname, recorder]);

  return null;
}
