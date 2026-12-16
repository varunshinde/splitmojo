import { settlementAction, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/settlements/:id/confirm-void — settlement lifecycle, web guards. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => settlementAction(me, id, "confirm-void"));
}
