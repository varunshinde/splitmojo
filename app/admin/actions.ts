"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAdmin, auditAdminAction } from "@/lib/admin";
import { forgetDevices, forgetNotifications } from "@/lib/notifications";
import { sendResetEmail, sendVerificationEmail } from "@/lib/auth-mail";
import type { User } from "@/lib/generated/prisma/client";

/**
 * Admin mutations. EVERY action re-runs requireAdmin() itself (the layout
 * gate is not a boundary), writes an AdminAuditLog row, and refuses the
 * self-destructive operations (an admin cannot suspend, demote, or delete
 * their own account — that is the lockout guard for a single-admin site).
 */

async function targetFrom(formData: FormData): Promise<{ admin: User; target: User }> {
  const admin = await requireAdmin();
  const id = String(formData.get("userId") ?? "");
  const target = await prisma.user.findUnique({ where: { id } }).catch(() => null);
  if (!target) redirect("/admin/users?notice=That user no longer exists.");
  return { admin, target: target as User };
}

function backToUser(id: string, notice: string): never {
  revalidatePath(`/admin/users/${id}`);
  revalidatePath("/admin/users");
  redirect(`/admin/users/${id}?notice=${encodeURIComponent(notice)}`);
}

export async function setProAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  const enabled = String(formData.get("enabled") ?? "") === "1";
  await prisma.user.update({ where: { id: target.id }, data: { isPro: enabled } });
  await auditAdminAction(admin, enabled ? "user.pro.grant" : "user.pro.revoke", "user", target.id, { email: target.email });
  backToUser(target.id, enabled ? "Pro granted." : "Pro removed.");
}

export async function setSuspendedAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  const suspended = String(formData.get("suspended") ?? "") === "1";
  if (target.id === admin.id) backToUser(target.id, "You can't suspend your own account.");
  await prisma.user.update({ where: { id: target.id }, data: { isSuspended: suspended } });
  if (suspended) {
    // Immediate cutoff: live sessions and pending sign-in challenges die now.
    await prisma.session.deleteMany({ where: { userId: target.id } });
    await prisma.loginChallenge.deleteMany({ where: { userId: target.id } });
    await forgetDevices(target.id);
  }
  await auditAdminAction(admin, suspended ? "user.suspend" : "user.unsuspend", "user", target.id, { email: target.email });
  backToUser(target.id, suspended ? "Account suspended and signed out everywhere." : "Suspension lifted.");
}

export async function setAdminAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  const enabled = String(formData.get("isAdmin") ?? "") === "1";
  if (target.id === admin.id) backToUser(target.id, "You can't change your own admin flag.");
  await prisma.user.update({ where: { id: target.id }, data: { isAdmin: enabled } });
  await auditAdminAction(admin, enabled ? "user.admin.grant" : "user.admin.revoke", "user", target.id, { email: target.email });
  backToUser(target.id, enabled ? "Admin access granted." : "Admin access removed.");
}

export async function verifyEmailAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  if (!target.emailVerifiedAt) {
    await prisma.user.update({ where: { id: target.id }, data: { emailVerifiedAt: new Date() } });
  }
  await auditAdminAction(admin, "user.verify_email", "user", target.id, { email: target.email });
  backToUser(target.id, "Email marked as verified.");
}

export async function revokeSessionsAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  const { count } = await prisma.session.deleteMany({ where: { userId: target.id } });
  await forgetDevices(target.id);
  await auditAdminAction(admin, "user.revoke_sessions", "user", target.id, { email: target.email, sessions: count });
  backToUser(target.id, `Signed out ${count} session${count === 1 ? "" : "s"}.`);
}

export async function revokeDevicesAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  const { count } = await prisma.trustedDevice.deleteMany({ where: { userId: target.id } });
  await auditAdminAction(admin, "user.revoke_devices", "user", target.id, { email: target.email, devices: count });
  backToUser(target.id, `Removed ${count} trusted device${count === 1 ? "" : "s"} — the next sign-in will need a code.`);
}

export async function sendResetAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  if (target.isPlaceholder || !target.passwordHash) {
    backToUser(target.id, "This account has no password to reset (it is an unclaimed invite placeholder).");
  }
  const result = await sendResetEmail(target.id).catch(() => null);
  await auditAdminAction(admin, "user.send_reset", "user", target.id, { email: target.email, sent: !!result });
  backToUser(target.id, result ? `Password reset email sent to ${target.email}.` : "The reset email could not be sent — check the mail service.");
}

export async function resendVerificationAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  if (target.isPlaceholder) backToUser(target.id, "Placeholder accounts get a setup link, not a verification email.");
  if (target.emailVerifiedAt) backToUser(target.id, "This email is already verified.");
  const result = await sendVerificationEmail(target.id).catch(() => null);
  await auditAdminAction(admin, "user.resend_verification", "user", target.id, { email: target.email, sent: !!result });
  backToUser(target.id, result ? `Verification email sent to ${target.email}.` : "The verification email could not be sent — check the mail service.");
}

/**
 * Tombstone a user exactly like self-service account deletion does (the row
 * stays as an anonymized "Deleted user" so other people's ledgers keep
 * balancing), minus the password confirmation — replaced here by typing the
 * account's email address into the confirm field.
 */
export async function deleteUserAction(formData: FormData) {
  const { admin, target } = await targetFrom(formData);
  if (target.id === admin.id) backToUser(target.id, "You can't delete your own account from the admin panel.");
  const confirm = String(formData.get("confirmEmail") ?? "").trim().toLowerCase();
  if (confirm !== target.email.toLowerCase()) {
    backToUser(target.id, "Deletion not confirmed — type the account's exact email address to delete it.");
  }
  await auditAdminAction(admin, "user.delete", "user", target.id, { email: target.email, name: target.name });
  await prisma.trustedDevice.deleteMany({ where: { userId: target.id } });
  await prisma.loginChallenge.deleteMany({ where: { userId: target.id } });
  await prisma.emailVerificationToken.deleteMany({ where: { userId: target.id } });
  await prisma.passwordResetToken.deleteMany({ where: { userId: target.id } });
  await prisma.session.deleteMany({ where: { userId: target.id } });
  await prisma.activity.updateMany({
    where: { userId: target.id },
    data: { message: "Activity by a deleted user" },
  }).catch(() => {});
  await prisma.loginAttempt.deleteMany({ where: { email: target.email } }).catch(() => {});
  await forgetDevices(target.id);
  await forgetNotifications(target.id);
  await prisma.user.update({
    where: { id: target.id },
    data: {
      name: "Deleted user",
      email: `deleted-${target.id}@deleted.splitmojo.invalid`,
      passwordHash: null,
      emailVerifiedAt: null,
      isPlaceholder: true,
      isAdmin: false,
      isPro: false,
      isSuspended: false,
    },
  });
  revalidatePath("/admin/users");
  redirect(`/admin/users?notice=${encodeURIComponent(`Deleted ${target.email} (tombstoned — shared history now shows "Deleted user").`)}`);
}

/* ---------------- Groups ---------------- */

async function groupFrom(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("groupId") ?? "");
  const group = await prisma.group.findUnique({ where: { id } }).catch(() => null);
  if (!group) redirect("/admin/groups?notice=That group no longer exists.");
  return { admin, group: group as NonNullable<typeof group> };
}

/** Hard-delete a group (cascades to members, expenses, settlements, and
 *  activity). Guarded by typing the group's exact name. */
export async function deleteGroupAction(formData: FormData) {
  const { admin, group } = await groupFrom(formData);
  const confirm = String(formData.get("confirmName") ?? "").trim();
  if (confirm !== group.name) {
    redirect(`/admin/groups/${group.id}?notice=${encodeURIComponent("Deletion not confirmed — type the group's exact name to delete it.")}`);
  }
  const [members, expenses] = await Promise.all([
    prisma.groupMember.count({ where: { groupId: group.id } }),
    prisma.expense.count({ where: { groupId: group.id } }),
  ]);
  await auditAdminAction(admin, "group.delete", "group", group.id, { name: group.name, members, expenses });
  await prisma.group.delete({ where: { id: group.id } });
  revalidatePath("/admin/groups");
  redirect(`/admin/groups?notice=${encodeURIComponent(`Deleted group "${group.name}" with ${members} members and ${expenses} expenses.`)}`);
}

export async function removeGroupMemberAction(formData: FormData) {
  const { admin, group } = await groupFrom(formData);
  const userId = String(formData.get("userId") ?? "");
  const member = await prisma.groupMember.findUnique({
    where: { userId_groupId: { userId, groupId: group.id } },
    include: { user: { select: { email: true, name: true } } },
  }).catch(() => null);
  if (!member) redirect(`/admin/groups/${group.id}?notice=${encodeURIComponent("That person is not a member of this group.")}`);
  // Expenses recorded against someone who never joined stay closed to them
  // (lib/expense-access.ts), so their row turns into a declined
  // invitation instead of disappearing.
  const row = { userId_groupId: { userId, groupId: group.id } };
  const recorded = member.status !== "MEMBER" && (await prisma.expense.count({
    where: { groupId: group.id, OR: [{ paidById: userId }, { splits: { some: { userId } } }] },
  })) > 0;
  if (recorded) await prisma.groupMember.update({ where: row, data: { status: "DECLINED" } });
  else await prisma.groupMember.delete({ where: row });
  await auditAdminAction(admin, "group.member.remove", "group", group.id, {
    group: group.name, removedUserId: userId, removedEmail: member.user.email,
  });
  revalidatePath(`/admin/groups/${group.id}`);
  redirect(`/admin/groups/${group.id}?notice=${encodeURIComponent(`Removed ${member.user.name} from the group. Their group balances no longer include this group.`)}`);
}

/* ---------------- Feature flags ----------------
 * FeatureFlag rows map a key to a JSON list of user ids the flag is enabled
 * for (per-user rollout, the app's existing model). */

function flagUserIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export async function createFlagAction(formData: FormData) {
  const admin = await requireAdmin();
  const key = String(formData.get("key") ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (!key) redirect("/admin/flags?notice=Enter a flag key (letters, numbers, dashes).");
  const existing = await prisma.featureFlag.findUnique({ where: { key } }).catch(() => null);
  if (existing) redirect("/admin/flags?notice=That flag already exists.");
  await prisma.featureFlag.create({ data: { key, enabledForUserIds: [] } });
  await auditAdminAction(admin, "flag.create", "feature_flag", key, {});
  revalidatePath("/admin/flags");
  redirect("/admin/flags?notice=" + encodeURIComponent(`Flag "${key}" created.`));
}

export async function deleteFlagAction(formData: FormData) {
  const admin = await requireAdmin();
  const key = String(formData.get("key") ?? "");
  await prisma.featureFlag.delete({ where: { key } }).catch(() => {});
  await auditAdminAction(admin, "flag.delete", "feature_flag", key, {});
  revalidatePath("/admin/flags");
  redirect("/admin/flags?notice=" + encodeURIComponent(`Flag "${key}" deleted.`));
}

export async function flagAddUserAction(formData: FormData) {
  const admin = await requireAdmin();
  const key = String(formData.get("key") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const flag = await prisma.featureFlag.findUnique({ where: { key } }).catch(() => null);
  if (!flag) redirect("/admin/flags?notice=That flag no longer exists.");
  const user = await prisma.user.findUnique({ where: { email } }).catch(() => null);
  if (!user) redirect("/admin/flags?notice=" + encodeURIComponent(`No user with email ${email}.`));
  const ids = flagUserIds(flag.enabledForUserIds);
  if (!ids.includes(user.id)) {
    await prisma.featureFlag.update({ where: { key }, data: { enabledForUserIds: [...ids, user.id] } });
  }
  await auditAdminAction(admin, "flag.user.add", "feature_flag", key, { email });
  revalidatePath("/admin/flags");
  redirect("/admin/flags?notice=" + encodeURIComponent(`${email} added to "${key}".`));
}

export async function flagRemoveUserAction(formData: FormData) {
  const admin = await requireAdmin();
  const key = String(formData.get("key") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const flag = await prisma.featureFlag.findUnique({ where: { key } }).catch(() => null);
  if (!flag) redirect("/admin/flags?notice=That flag no longer exists.");
  const ids = flagUserIds(flag.enabledForUserIds).filter((i) => i !== userId);
  await prisma.featureFlag.update({ where: { key }, data: { enabledForUserIds: ids } });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
  await auditAdminAction(admin, "flag.user.remove", "feature_flag", key, { email: user?.email ?? userId });
  revalidatePath("/admin/flags");
  redirect("/admin/flags?notice=" + encodeURIComponent(`Removed from "${key}".`));
}

/** Run the nightly housekeeping on demand (same code path as the cron). */
export async function runCleanupForm() {
  const admin = await requireAdmin();
  const { runCleanup } = await import("@/lib/cleanup");
  const result = await runCleanup();
  await auditAdminAction(admin, "system.cleanup.run", "system", null, { ...result });
  revalidatePath("/admin");
  redirect("/admin");
}

/** Flip a feedback item between OPEN and RESOLVED. */
export async function setFeedbackStatusForm(formData: FormData) {
  const admin = await requireAdmin();
  const id = String(formData.get("feedbackId") ?? "");
  const status = String(formData.get("status") ?? "") === "RESOLVED" ? "RESOLVED" : "OPEN";
  const item = await prisma.feedback.findUnique({ where: { id } }).catch(() => null);
  if (!item) redirect("/admin/feedback");
  await prisma.feedback.update({ where: { id }, data: { status } });
  await auditAdminAction(admin, status === "RESOLVED" ? "feedback.resolve" : "feedback.reopen", "feedback", id, { category: item.category });
  revalidatePath("/admin/feedback");
  redirect("/admin/feedback");
}
