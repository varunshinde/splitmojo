import { deletePushTokenResponse, registerPushTokenResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/push-tokens — register this device for push (storage only). */
export async function POST(request: Request) {
  return registerPushTokenResponse(request);
}

/** DELETE /api/v1/push-tokens — unregister this device. */
export async function DELETE(request: Request) {
  return deletePushTokenResponse(request);
}
