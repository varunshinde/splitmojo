import { deleteItem, withBearer } from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/expenses/:id/items/:itemId — remove a receipt item. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; itemId: string }> },
) {
  const { id, itemId } = await params;
  return withBearer(request, (me) => deleteItem(me, id, itemId));
}
