import { uploadReceipt, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses/:id/receipt — multipart receipt upload, payer only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => uploadReceipt(me, id, request));
}
