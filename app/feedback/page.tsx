import { requireUser } from "@/lib/auth";
import { flashText } from "@/lib/flash";
import { FeedbackForm } from "@/components/FeedbackForm";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

export default async function FeedbackPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Feedback</h1>
      <p className="text-sm text-neutral-500">
        Found a bug, or have an idea that would make SplitMojo better? Tell us here — every message is read.
        For a bug, the most helpful reports say what you did, what you expected, and what actually happened.
      </p>
      {flashText(sp.notice, "notice") && <div className="rounded-lg border border-brand/40 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}
      <Card className="p-5">
        <FeedbackForm />
      </Card>
    </div>
  );
}
