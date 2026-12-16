import { getDefaultSplitResponse, putDefaultSplitResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/settings/default-split — the user's default splits. */
export async function GET(request: Request) {
  return getDefaultSplitResponse(request);
}

/** PUT /api/v1/settings/default-split — save a default split (web semantics). */
export async function PUT(request: Request) {
  return putDefaultSplitResponse(request);
}
