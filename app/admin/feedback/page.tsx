import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { setFeedbackStatusForm } from "../actions";
import { Avatar } from "@/components/Avatar";
import { Button, Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

const CATEGORY_LABEL: Record<string, string> = { bug: "Bug", idea: "Idea", other: "Other" };

export default async function AdminFeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const status = sp.status === "RESOLVED" ? "RESOLVED" : "OPEN";
  const [items, openCount, resolvedCount] = await Promise.all([
    prisma.feedback.findMany({
      where: { status },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { user: { select: { name: true, email: true } } },
    }),
    prisma.feedback.count({ where: { status: "OPEN" } }),
    prisma.feedback.count({ where: { status: "RESOLVED" } }),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex gap-2 text-sm">
        <a href="/admin/feedback?status=OPEN" className={`rounded-lg px-3 py-1.5 font-medium ${status === "OPEN" ? "bg-brand text-onbrand" : "border border-neutral-300 bg-white"}`}>Open ({openCount})</a>
        <a href="/admin/feedback?status=RESOLVED" className={`rounded-lg px-3 py-1.5 font-medium ${status === "RESOLVED" ? "bg-brand text-onbrand" : "border border-neutral-300 bg-white"}`}>Resolved ({resolvedCount})</a>
      </div>
      {items.length === 0 ? (
        <Card className="p-6 text-center text-sm text-neutral-500">No {status.toLowerCase()} feedback.</Card>
      ) : (
        <div className="space-y-3">
          {items.map((f) => (
            <Card key={f.id} className="p-4">
              <div className="mb-2 flex items-center gap-2">
                <Avatar name={f.user?.name ?? "Deleted user"} seed={f.user?.email} size="sm" />
                <span className="font-medium">{f.user?.name ?? "Deleted user"}</span>
                <span className="text-xs text-neutral-500">{f.user?.email ?? ""}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${f.category === "bug" ? "bg-red-100 text-red-700" : f.category === "idea" ? "bg-brand-light text-brand-dark" : "bg-neutral-100 text-neutral-600"}`}>
                  {CATEGORY_LABEL[f.category] ?? f.category}
                </span>
                <span className="ml-auto text-xs text-neutral-400">{f.createdAt.toISOString().slice(0, 10)} UTC</span>
              </div>
              <p className="whitespace-pre-wrap text-sm text-neutral-700">{f.message}</p>
              <form action={setFeedbackStatusForm} className="mt-3">
                <input type="hidden" name="feedbackId" value={f.id} />
                <input type="hidden" name="status" value={status === "OPEN" ? "RESOLVED" : "OPEN"} />
                <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">
                  {status === "OPEN" ? "Mark resolved" : "Reopen"}
                </Button>
              </form>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
