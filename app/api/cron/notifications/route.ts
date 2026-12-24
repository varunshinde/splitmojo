import { NextResponse } from "next/server";
import { runNotificationJob } from "@/lib/notifications";

export const dynamic = "force-dynamic";

// Sends whatever is due, queues the monthly summary, and drops devices
// that are gone. Two daily runs in vercel.json, twelve hours apart, so
// one of them is always daytime for the reader. Calling it more often is
// safe and makes batches arrive sooner. Same secret as the cleanup job.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ ok: true, ...(await runNotificationJob()) });
}
