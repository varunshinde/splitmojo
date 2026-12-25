import { settlePreview, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** GET /api/v1/settle/:personId/preview — what a payment would record. */
export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  return withBearer(request, (me) => settlePreview(me, personId, new URL(request.url)));
}
