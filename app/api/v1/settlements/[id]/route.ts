import { getSettlement, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** GET /api/v1/settlements/:id — parties only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => getSettlement(me, id));
}
