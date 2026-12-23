import { trustedDevicesResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/trusted-devices — own devices only. Optional
 *  X-Device-Token header flags the current device. */
export async function GET(request: Request) {
  return trustedDevicesResponse(request);
}
