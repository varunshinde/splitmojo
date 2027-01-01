import { readJson, recompose, recomposeSchema, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses/:id/recompose — replace items, charges,
 *  split mode and final total in one guarded operation (#360).
 *  Payer only; participants can view the breakdown.
 *  Optional baseVersion + idempotency key (header or body). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, async (me) =>
    recompose(me, id, await readJson(request, recomposeSchema), request.headers.get("idempotency-key")),
  );
}
