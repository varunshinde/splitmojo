import { deleteExpense, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses/:id/delete — void, history kept. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, (me) => deleteExpense(me, id));
}
