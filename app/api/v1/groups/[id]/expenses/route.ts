import {
  createGroupExpense,
  expenseCreateSchema,
  readJson,
  withBearer,
} from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups/:id/expenses — group expense, members only. Optional Idempotency-Key header (#347). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, async (me) =>
    createGroupExpense(me, id, await readJson(request, expenseCreateSchema), request.headers.get("idempotency-key")),
  );
}
