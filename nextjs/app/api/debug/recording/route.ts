import { NextResponse } from "next/server";
import { getAuthorizedSession } from "@/lib/permissions";
import { isDebugRecordingUser } from "@/lib/users";

// Answer whether the signed-in account is marked for debug recording
export async function GET() {
  try {
    const session = await getAuthorizedSession();
    if (!session?.user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    return NextResponse.json({ is_recording: await isDebugRecordingUser(session.user.id) });
  } catch (error) {
    console.error("Error in GET /api/debug/recording:", error);
    return NextResponse.json({ error: "Failed to read the debug recording flag" }, { status: 500 });
  }
}
