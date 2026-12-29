import { NextRequest, NextResponse } from "next/server";
import { getAuthorizedSession } from "@/lib/permissions";
import { isDebugRecordingUser } from "@/lib/users";
import { appendDebugRecords, DebugStorageFullError, isPageId } from "@/lib/debug/recordStore";
import { MAX_REQUEST_BYTES, MAX_REQUEST_RECORDS } from "@/lib/debug/recordLimits";
import { readBodyWithin } from "@/lib/debug/requestBody";

function parseJson(text: string): { page?: unknown; records?: unknown } | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Store a page's debug records, refusing any account not marked for debug recording
// NOTE: The flag is read from the database on every request, to avoid recording an account after its flag is cleared
export async function POST(request: NextRequest) {
  try {
    const session = await getAuthorizedSession();
    if (!session?.user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await isDebugRecordingUser(session.user.id))) {
      return NextResponse.json({ error: "This account is not recorded" }, { status: 403 });
    }

    // Refuse a body that is not JSON by its headers, to avoid another site's form adding records
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return NextResponse.json({ error: "Records must be sent as JSON" }, { status: 415 });
    }
    const bytes = await readBodyWithin(request, MAX_REQUEST_BYTES);
    if (!bytes) {
      return NextResponse.json({ error: `A request may carry up to ${MAX_REQUEST_BYTES} bytes` }, { status: 413 });
    }

    const body = parseJson(bytes.toString("utf8"));
    if (!body || !isPageId(body.page) || !Array.isArray(body.records) || body.records.length > MAX_REQUEST_RECORDS) {
      return NextResponse.json(
        { error: `A page id and a list of up to ${MAX_REQUEST_RECORDS} records are required` },
        { status: 400 }
      );
    }

    return NextResponse.json({ stored: await appendDebugRecords(session.user.id, body.page, body.records) });
  } catch (error) {
    if (error instanceof DebugStorageFullError) {
      return NextResponse.json({ error: "Today's debug records are full" }, { status: 507 });
    }
    console.error("Error in POST /api/debug/records:", error);
    return NextResponse.json({ error: "Failed to store debug records" }, { status: 500 });
  }
}
