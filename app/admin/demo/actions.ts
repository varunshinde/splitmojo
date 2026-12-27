"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAdmin, auditAdminAction } from "@/lib/admin";
import { generateDemoBatch, removeDemoBatch, DemoDataError } from "@/lib/demo-data";

/**
 * Demo-data mutations. Like every admin action, each one re-runs
 * requireAdmin() itself (non-admins get a 404), writes an
 * AdminAuditLog row, and requires typed confirmation: the target
 * account's exact email address, same pattern as admin user deletion.
 */

function back(notice: string): never {
  revalidatePath("/admin/demo");
  redirect(`/admin/demo?notice=${encodeURIComponent(notice)}`);
}

export async function generateDemoAction(formData: FormData) {
  const admin = await requireAdmin();
  const targetUserId = String(formData.get("targetUserId") ?? "");
  const kinds = formData.getAll("kinds").map(String);
  const target = await prisma.user.findUnique({ where: { id: targetUserId } }).catch(() => null);
  if (!target) back("Pick a target user first (search by email, then select the account).");
  const confirm = String(formData.get("confirmEmail") ?? "").trim().toLowerCase();
  if (confirm !== target!.email.toLowerCase()) {
    back(`Not generated — type the target account's exact email (${target!.email}) to confirm.`);
  }
  try {
    const result = await generateDemoBatch(prisma, { targetUserId: target!.id, adminId: admin.id, kinds });
    await auditAdminAction(admin, "demo.generate", "demo_batch", result.batchId, {
      targetUserId: target!.id,
      targetEmail: target!.email,
      kinds: result.kinds,
      rows: result.totalRows,
      counts: result.counts,
    });
    back(`Demo batch created for ${target!.email}: ${result.totalRows} rows (${result.kinds.join(", ")}). Remove it any time from the list below.`);
  } catch (e) {
    if (e instanceof DemoDataError) back(e.message);
    throw e;
  }
}

export async function removeDemoAction(formData: FormData) {
  const admin = await requireAdmin();
  const batchId = String(formData.get("batchId") ?? "");
  const batch = await prisma.demoBatch.findUnique({ where: { id: batchId } }).catch(() => null);
  if (!batch) back("That demo batch no longer exists.");
  const target = await prisma.user.findUnique({ where: { id: batch!.targetUserId } }).catch(() => null);
  const confirm = String(formData.get("confirmEmail") ?? "").trim().toLowerCase();
  if (!target || confirm !== target.email.toLowerCase()) {
    back("Not removed — type the target account's exact email address to confirm removal.");
  }
  try {
    const result = await removeDemoBatch(prisma, batch!.id);
    await auditAdminAction(admin, "demo.remove", "demo_batch", batch!.id, {
      targetUserId: batch!.targetUserId,
      targetEmail: target!.email,
      alreadyRemoved: result.alreadyRemoved,
      rowsDeleted: result.totalDeleted,
      counts: result.deleted,
    });
    back(result.alreadyRemoved
      ? "That demo batch was already removed; nothing changed."
      : `Demo batch removed for ${target!.email}: ${result.totalDeleted} manifest rows deleted. Real data was not touched.`);
  } catch (e) {
    if (e instanceof DemoDataError) back(e.message);
    throw e;
  }
}
