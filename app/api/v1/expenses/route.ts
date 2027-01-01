import {
  createFriendExpense,
  expenseCreateSchema,
  readJson,
  withBearer,
} from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses — friend (non-group) expense. Optional Idempotency-Key header (#347). */
export async function POST(request: Request) {
  return withBearer(request, async (me) =>
    createFriendExpense(me, await readJson(request, expenseCreateSchema), request.headers.get("idempotency-key")),
  );
}
