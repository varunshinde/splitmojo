import { addTip, addTipSchema, readJson, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses/:id/add-tip — add tip after save (#360).
 *  Body: { tipCents } or { tipPercent, tipBasis?: "subtotal"|"total" },
 *  optional baseVersion + idempotency key (header or body). Returns
 *  the expense, per-person deltas, and settlementsAlreadyExist. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, async (me) =>
    addTip(me, id, await readJson(request, addTipSchema), request.headers.get("idempotency-key")),
  );
}
