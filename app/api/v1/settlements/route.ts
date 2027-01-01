import {
  createSettlement,
  readJson,
  settlementCreateSchema,
  withBearer,
} from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/settlements — record a payment, pending confirmation. Optional Idempotency-Key header (#347). */
export async function POST(request: Request) {
  return withBearer(request, async (me) =>
    createSettlement(me, await readJson(request, settlementCreateSchema), request.headers.get("idempotency-key")),
  );
}
