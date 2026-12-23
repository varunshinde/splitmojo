import { deleteDefaultSplitResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/settings/default-split/:id — remove one own rule. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return deleteDefaultSplitResponse(request, id);
}
