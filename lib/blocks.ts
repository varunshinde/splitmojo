import { prisma } from "@/lib/db";

/**
 * Block checks shared by web actions and API v1 (#331).
 *
 * A BLOCKED friendship is a mutual safety boundary: neither party may
 * be brought into a group with the other by a third party, and neither
 * may start a new charge or settlement claim against the other through
 * a shared group. These helpers only answer yes/no; callers must keep
 * the outward behavior non-revealing (suppressed invitations, generic
 * errors) so a block is never disclosed to the blocked party or to a
 * third-party inviter.
 */

/** True when a BLOCKED friendship exists in either direction between
 *  `userId` and any of `otherIds`. */
export async function isBlockedWithAny(userId: string, otherIds: string[]): Promise<boolean> {
  const others = [...new Set(otherIds)].filter((id) => id && id !== userId);
  if (others.length === 0) return false;
  const row = await prisma.friendship.findFirst({
    where: {
      status: "BLOCKED",
      OR: [
        { userAId: userId, userBId: { in: others } },
        { userBId: userId, userAId: { in: others } },
      ],
    },
    select: { id: true },
  });
  return !!row;
}

/** True when the two users have a BLOCKED friendship in either direction. */
export async function isBlockedPair(userId: string, otherId: string): Promise<boolean> {
  return isBlockedWithAny(userId, [otherId]);
}

/**
 * True when creating this expense would start a new charge across a
 * block: the payer charging a blocked participant (or being charged by
 * one), or the creator recording a charge involving someone they have
 * a block with. A third party splitting an expense among a group that
 * happens to contain a blocked pair is not itself a charge between
 * that pair, so participant-vs-participant pairs are not checked.
 */
export async function expenseCrossesBlock(
  creatorId: string,
  paidById: string,
  participantIds: string[],
): Promise<boolean> {
  const involved = [...new Set([paidById, ...participantIds])];
  if (await isBlockedWithAny(creatorId, involved)) return true;
  return isBlockedWithAny(paidById, participantIds);
}
