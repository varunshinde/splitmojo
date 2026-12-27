// Pure logic for the global search overlay: result shapes, ranking,
// contextual actions, and recent-search list handling. DB access lives
// in lib/search-data.ts; everything decidable without I/O lives here
// and is tested.

export const SEARCH_MIN_QUERY_LENGTH = 2;
export const SEARCH_CAPS = { friends: 5, groups: 5, expenses: 8, actions: 4 } as const;

export interface SearchFriend {
  id: string;
  name: string;
  email: string;
  pending: boolean;
  isPlaceholder: boolean;
}

export interface SearchGroup {
  id: string;
  name: string;
  invited: boolean;
}

export interface SearchExpense {
  id: string;
  description: string;
  amountInCents: number;
  /** The signed-in user's exact split-row share (#257), or null when
   *  they paid but are not in the split. Never inferred from the
   *  total or headcount, so uneven splits stay exact. */
  myShareInCents: number | null;
  currency: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  groupName: string | null;
  paidByName: string;
  paidByMe: boolean;
  voided: boolean;
  hasReceipt: boolean;
}

export type SearchActionKind = "add-expense" | "add-expense-friend" | "add-expense-group" | "scan-receipt" | "settle-friend";

export interface SearchAction {
  kind: SearchActionKind;
  label: string;
  /** Navigation target. Money-moving actions only ever navigate to the
   *  settle page with the person preselected — they never execute. */
  href: string | null; // null = scan receipt (opens the camera flow)
}

export interface SearchResults {
  friends: SearchFriend[];
  groups: SearchGroup[];
  expenses: SearchExpense[];
  actions: SearchAction[];
  /** Per-section: more matches exist than the cap shows (#121).
   *  A boolean, not a total — candidate fetches are themselves capped,
   *  so an exact count would need duplicate count queries that can
   *  drift from the rows. The UI says "showing first N" instead. */
  hasMore: { friends: boolean; groups: boolean; expenses: boolean };
}

export const EMPTY_SEARCH_RESULTS: SearchResults = {
  friends: [],
  groups: [],
  expenses: [],
  actions: [],
  hasMore: { friends: false, groups: false, expenses: false },
};

export function normalizeQuery(raw: unknown): string {
  return String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
}

/** Query tokens for multi-word matching (#120), capped so a pasted
 *  sentence cannot turn into an unbounded AND chain. */
export function queryTokens(query: string): string[] {
  return normalizeQuery(query).toLowerCase().split(" ").filter(Boolean).slice(0, 6);
}

/** Every query token appears in at least one of `texts` (#120). */
export function matchesAllTokens(texts: string[], query: string): boolean {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return false;
  const haystacks = texts.map((t) => t.toLowerCase());
  return tokens.every((token) => haystacks.some((h) => h.includes(token)));
}

/**
 * Match strength of `query` against a display name, higher is better:
 * exact > prefix > word prefix > substring > all-tokens (any order,
 * #120) > no match (0). Case-insensitive. A multi-word query whose
 * words all appear — "nair priya" for Priya Nair, "noodle dinner" for
 * a noodle-place dinner — matches, but always ranks below an
 * exact-phrase substring hit, so phrase order still wins. Single-word
 * queries score exactly as before.
 */
export function matchScore(name: string, query: string): number {
  const n = name.trim().toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q || !n) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  if (n.split(/\s+/).some((word) => word.startsWith(q))) return 60;
  if (n.includes(q)) return 40;
  const tokens = queryTokens(q);
  if (tokens.length > 1 && tokens.every((token) => n.includes(token))) {
    const words = n.split(/\s+/);
    return tokens.every((token) => words.some((word) => word.startsWith(token))) ? 30 : 20;
  }
  return 0;
}

/** Rank name-matched rows best-first; ties keep input order. */
export function rankByName<T extends { name: string }>(rows: T[], query: string, cap: number): T[] {
  return rows
    .map((row, i) => ({ row, i, score: matchScore(row.name, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, cap)
    .map((x) => x.row);
}

/** Rank expenses: description match strength first, then most recent. */
export function rankExpenses(rows: SearchExpense[], query: string, cap: number): SearchExpense[] {
  return rows
    .map((row, i) => ({ row, i, score: matchScore(row.description, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.row.date.localeCompare(a.row.date) || a.i - b.i)
    .slice(0, cap)
    .map((x) => x.row);
}

const SCAN_WORDS = ["scan", "receipt", "photo", "camera"];
const ADD_WORDS = ["add", "expense", "new", "split"];

/**
 * Contextual actions for a query and its matches. A matched friend adds
 * "Add expense with …" and "Settle up with …" (navigation only — the
 * settle page asks for confirmation); a matched group adds
 * "+ Add expense in …". Scan/add appear when the query asks for them.
 *
 * Eligibility (#119): a pending friend can be split with (owner rule),
 * so Add expense stays, but Settle up is suppressed — it landed on a
 * "settled up" page with no mention the request is still pending. The
 * group slot goes to the first group the user is a member of; an
 * invited-only group gets no Add-expense action (it landed on the
 * invitation screen, not a form), and its row already navigates to
 * the invitation. Placeholder friends are not pending: they can hold
 * a balance, so settle stays for them.
 */
export function buildSearchActions(query: string, friends: SearchFriend[], groups: SearchGroup[]): SearchAction[] {
  const q = query.trim().toLowerCase();
  const actions: SearchAction[] = [];
  const topFriend = friends[0];
  const topGroup = groups.find((g) => !g.invited);
  if (topGroup) {
    actions.push({
      kind: "add-expense-group",
      label: `+ Add expense in ${topGroup.name}`,
      href: `/groups/${topGroup.id}?tab=expenses`,
    });
  }
  if (topFriend) {
    actions.push({
      kind: "add-expense-friend",
      label: `+ Add expense with ${topFriend.name}`,
      href: `/expenses/new?friend=${topFriend.id}`,
    });
    if (!topFriend.pending) {
      actions.push({
        kind: "settle-friend",
        label: `Settle up with ${topFriend.name}`,
        href: `/settle?person=${topFriend.id}`,
      });
    }
  }
  if (SCAN_WORDS.some((w) => w.startsWith(q) || q.startsWith(w))) {
    actions.push({ kind: "scan-receipt", label: "Scan receipt", href: null });
  } else if (ADD_WORDS.some((w) => w.startsWith(q) || q.startsWith(w))) {
    actions.push({ kind: "add-expense", label: "+ Add expense", href: "/expenses/new" });
  }
  return actions.slice(0, SEARCH_CAPS.actions);
}

/** Suggested actions shown on empty query, below any recents (#255). */
export const SUGGESTED_ACTIONS: SearchAction[] = [
  { kind: "add-expense", label: "+ Add expense", href: "/expenses/new" },
  { kind: "scan-receipt", label: "Scan receipt", href: null },
];

// Recent searches are client-only (localStorage), never server-stored.
export const RECENT_SEARCHES_KEY = "splitmojo.recent-searches";
export const RECENT_SEARCHES_MAX = 5;

export function parseRecentSearches(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, RECENT_SEARCHES_MAX);
  } catch {
    return [];
  }
}

export function addRecentSearch(recents: string[], query: string): string[] {
  const q = normalizeQuery(query);
  if (q.length < SEARCH_MIN_QUERY_LENGTH) return recents;
  return [q, ...recents.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_SEARCHES_MAX);
}
