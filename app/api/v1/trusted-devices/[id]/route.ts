import { deleteTrustedDeviceResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/trusted-devices/:id — forget one own device. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return deleteTrustedDeviceResponse(request, id);
}
