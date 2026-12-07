"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { flashUrl } from "@/lib/flash";
import { FEEDBACK_MAX_CHARS, FEEDBACK_DAILY_LIMIT, FEEDBACK_CATEGORIES } from "@/lib/feedback";

const CATEGORIES = new Set<string>(FEEDBACK_CATEGORIES);

export async function submitFeedbackForm(formData: FormData) {
  const me = await requireUser();
  const category = String(formData.get("category") ?? "other");
  const message = String(formData.get("message") ?? "").trim();
  if (!CATEGORIES.has(category)) redirect(flashUrl("/feedback", "error", "feedback_empty"));
  if (!message) redirect(flashUrl("/feedback", "error", "feedback_empty"));
  if (message.length > FEEDBACK_MAX_CHARS) redirect(flashUrl("/feedback", "error", "feedback_too_long"));
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const sentToday = await prisma.feedback.count({ where: { userId: me.id, createdAt: { gte: since } } });
  if (sentToday >= FEEDBACK_DAILY_LIMIT) redirect(flashUrl("/feedback", "error", "feedback_throttled"));
  await prisma.feedback.create({ data: { userId: me.id, category, message } });
  revalidatePath("/feedback");
  redirect(flashUrl("/feedback", "notice", "feedback_sent"));
}
