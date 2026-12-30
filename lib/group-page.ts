// Pure helpers for the group page (#325, #326), kept out of the page
// component so the tab whitelist and month-axis trimming are unit
// tested directly instead of only by source inspection.

export type GroupTab = "balances" | "expenses" | "members" | "activity";

/** Whitelist the ?tab= param (#326): the four real tabs pass, the
 *  legacy settle/charts aliases keep working for old shared links,
 *  and anything else (unknown, empty, wrong case) falls back to
 *  Balances instead of rendering an empty page. */
export function parseGroupTab(raw: string | undefined): GroupTab {
  if (raw === "settle") return "balances";
  if (raw === "charts") return "expenses";
  if (raw === "balances" || raw === "expenses" || raw === "members" || raw === "activity") return raw;
  return "balances";
}

/** Trim leading zero months from a fixed window ending at the current
 *  month (#325): months before the group first spent are empty axis,
 *  but interior gaps and a zero current month are real inactivity and
 *  stay. An all-zero window is kept whole — it truthfully says "no
 *  recent spending" and must not collapse to an empty section. */
export function trimLeadingZeroMonths<T extends { cents: number }>(months: T[]): T[] {
  const first = months.findIndex((m) => m.cents > 0);
  return first <= 0 ? months : months.slice(first);
}

export type GroupInviteOutcome = "added" | "already-member" | "declined" | "invalid";

/** Honest bulk-invite summary (#323), shared by the web actions and
 *  the API helper so they cannot drift: any real invitation wins;
 *  otherwise all-already-member is its own notice; a declined or
 *  invalid address in the mix is an error, never "invitation sent". */
export function summarizeGroupInviteOutcomes(outcomes: GroupInviteOutcome[]): GroupInviteOutcome {
  if (outcomes.some((o) => o === "added")) return "added";
  if (outcomes.length > 0 && outcomes.every((o) => o === "already-member")) return "already-member";
  if (outcomes.some((o) => o === "declined")) return "declined";
  return "invalid";
}
