import { feedbackResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/feedback — in-app feedback, web limits. */
export async function POST(request: Request) {
  return feedbackResponse(request);
}
