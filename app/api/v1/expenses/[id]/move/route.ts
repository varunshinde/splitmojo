import { getMoveOptions, moveExpense, moveExpenseSchema, readJson, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** GET /api/v1/expenses/:id/move — where an expense outside groups can
 *  go: my groups, with who is in the way of each, and my friends. */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  return withBearer(request, (me) => getMoveOptions(me, id));
}

/** POST /api/v1/expenses/:id/move — move it into a group
 *  ({ groupId }) or from one friend to another
 *  ({ fromUserId, toUserId }). Optional baseVersion. Returns the
 *  expense, as an edit does. */
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  return withBearer(request, async (me) => moveExpense(me, id, await readJson(request, moveExpenseSchema)));
}
