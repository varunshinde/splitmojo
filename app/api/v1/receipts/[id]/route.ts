import { downloadReceipt, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** GET /api/v1/receipts/:id — authenticated receipt bytes, participants only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => downloadReceipt(me, id));
}
