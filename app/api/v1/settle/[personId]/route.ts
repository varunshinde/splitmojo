import { settleOptions, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** GET /api/v1/settle/:personId — every open balance with one person. */
export async function GET(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  return withBearer(request, (me) => settleOptions(me, personId));
}
