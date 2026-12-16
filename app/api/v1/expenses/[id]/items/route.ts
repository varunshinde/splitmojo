import { addItem, itemCreateSchema, readJson, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/expenses/:id/items — add a receipt item. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withBearer(request, async (me) => addItem(me, id, await readJson(request, itemCreateSchema)));
}
