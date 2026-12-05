import { NextResponse } from "next/server";
import { runCleanup } from "@/lib/cleanup";

export const dynamic = "force-dynamic";

// Vercel Cron target (see vercel.json). Vercel sends
// `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set in the
// project env. Without the secret configured, the route refuses to run
// at all — an unauthenticated cleanup endpoint would be a deletion API.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await runCleanup();
  return NextResponse.json({ ok: true, ...result });
}
