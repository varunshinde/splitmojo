import { deleteExpense, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses/:id/delete — delete (soft delete: hidden from normal lists/search, balances stop, activity recorded, payer/deleter can restore; receipt removed). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => deleteExpense(me, id));
}
