import {
  createGroupExpense,
  expenseCreateSchema,
  readJson,
  withBearer,
} from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups/:id/expenses — group expense, members only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, async (me) =>
    createGroupExpense(me, id, await readJson(request, expenseCreateSchema)),
  );
}
