import {
  expensePatchSchema,
  getExpense,
  patchExpense,
  readJson,
  withBearer,
} from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** GET /api/v1/expenses/:id — participant or group-member visibility. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => getExpense(me, id));
}

/** PATCH /api/v1/expenses/:id — metadata for participants;
 *  amount/items/charges/tip/split changes are payer-only. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, async (me) =>
    patchExpense(me, id, await readJson(request, expensePatchSchema)),
  );
}
