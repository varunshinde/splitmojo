import { BUILD_ID } from "@/lib/version";

export const dynamic = "force-dynamic";

/**
 * The running deployment's build id, for the VersionCheck banner. This is
 * deliberately tiny and cache-free: an open tab polls it every few minutes
 * (one small JSON response — no websockets, no push infrastructure), and a
 * changed value means a new version is live.
 */
export async function GET() {
  return Response.json(
    { buildId: BUILD_ID },
    { headers: { "Cache-Control": "no-store" } },
  );
}
