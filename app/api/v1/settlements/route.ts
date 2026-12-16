import {
  createSettlement,
  readJson,
  settlementCreateSchema,
  withBearer,
} from "@/lib/api-v1-ledger";

export const dynamic = "force-dynamic";

/** POST /api/v1/settlements — record a payment, pending confirmation. */
export async function POST(request: Request) {
  return withBearer(request, async (me) =>
    createSettlement(me, await readJson(request, settlementCreateSchema)),
  );
}
