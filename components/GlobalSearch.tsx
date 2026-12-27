"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { Avatar } from "./Avatar";
import { CameraIcon, useScanTrigger } from "./ScanReceipt";
import { globalSearchAction } from "@/app/search-actions";
import { formatMoney } from "@/lib/format";
import {
  RECENT_SEARCHES_KEY,
  SEARCH_CAPS,
  SEARCH_MIN_QUERY_LENGTH,
  SUGGESTED_ACTIONS,
  addRecentSearch,
  parseRecentSearches,
  type SearchAction,
  type SearchResults,
} from "@/lib/search";

/* Global search: a layer over every logged-in page, not a destination.
   A search pill lives in the (already sticky) header — desktop shows a
   wide pill with the ⌘K hint, phones a compact pill — so it costs no
   extra viewport height and never touches the bottom tab bar. ⌘K /
   Ctrl+K opens the overlay from anywhere; Esc closes and focus returns
   to the pill. Results are grouped Friends / Groups / Expenses /
   Actions, scoped server-side to the signed-in user's own data.
   Money-moving actions only navigate to the settle page with the
   person preselected — nothing executes from search. */

type Item = {
  key: string;
  section: string;
  label: string;
  sublabel?: string;
  href: string | null; // null = scan receipt
  avatarName?: string;
  avatarSeed?: string;
  badge?: string;
  amount?: string;
  /** Literal caption under the amount (#257): "your share" / "total". */
  amountCaption?: string;
  /** Second, muted amount line, e.g. "USD 40.00 total" (#257). */
  subAmount?: string;
  /** Expense rows: 36px icon tile + voided amount treatment (#122). */
  tile?: boolean;
  voided?: boolean;
  /** Expense rows open the edit form (#259): pencil tile + label. */
  edit?: boolean;
  /** Full accessible name when the row action needs stating (#259). */
  ariaLabel?: string;
};

const LISTBOX_ID = "global-search-listbox";

function SearchIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  );
}

function PencilIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
    >
      <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </svg>
  );
}

function actionItem(action: SearchAction): Item {
  return {
    key: `action-${action.kind}-${action.label}`,
    section: "Actions",
    label: action.label,
    href: action.href,
  };
}

export function GlobalSearch() {
  const router = useRouter();
  const pathname = usePathname();
  const scanTrigger = useScanTrigger();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recents, setRecents] = useState<string[]>([]);
  const pillRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const requestSeq = useRef(0);

  const trimmed = query.trim();
  const searching = trimmed.length >= SEARCH_MIN_QUERY_LENGTH;

  const items = useMemo<Item[]>(() => {
    if (!searching) {
      const recentItems = recents.map((r) => ({
        key: `recent-${r}`,
        section: "Recent searches",
        label: r,
        href: `__recent__:${r}`,
      }));
      // #255: recents sit above the suggested actions, never replace
      // them — Add expense/Scan stay one tap away after first use.
      // One flat items list keeps keyboard selection and
      // aria-activedescendant in the same model. The 1-character
      // keep-typing state keeps its previous shape.
      if (trimmed.length === 1) {
        return recents.length > 0 ? recentItems : SUGGESTED_ACTIONS.map(actionItem);
      }
      return [...recentItems, ...SUGGESTED_ACTIONS.map(actionItem)];
    }
    if (!results) return [];
    return [
      ...results.friends.map((f) => ({
        key: `friend-${f.id}`,
        section: "Friends",
        label: f.name,
        sublabel: f.pending
          ? "Pending friend request"
          : f.isPlaceholder
            ? "Invited, not signed up yet"
            : f.email,
        href: f.pending ? "/friends" : `/friends/${f.id}`,
        avatarName: f.name,
        avatarSeed: f.email,
      })),
      ...results.groups.map((g) => ({
        key: `group-${g.id}`,
        section: "Groups",
        label: g.name,
        sublabel: g.invited ? "You've been invited" : "Group",
        href: `/groups/${g.id}`,
        badge: g.name.slice(0, 1).toUpperCase(),
      })),
      ...results.expenses.map((e) => ({
        key: `expense-${e.id}`,
        section: "Expenses",
        label: e.description,
        // Front-load the decision-relevant fields (#122): voided and
        // paid-by can never be truncated away on a phone; the group
        // name and receipt marker are the tail that may clip.
        // #259: tapping opens the edit form — say so up front.
        // Voided rows land on the voided notice, never the form.
        sublabel: `${e.voided ? "Voided · " : "Edit · "}paid by ${e.paidByMe ? "you" : e.paidByName} · ${e.date} · ${e.groupName ?? "Friend expense"}${e.hasReceipt ? " · receipt attached" : ""}`,
        ariaLabel: e.voided
          ? `Voided expense ${e.description}, total ${formatMoney(e.amountInCents, e.currency)}`
          : `Edit expense ${e.description}${e.myShareInCents !== null ? `, your share ${formatMoney(e.myShareInCents, e.currency)}` : ""}, total ${formatMoney(e.amountInCents, e.currency)}`,
        edit: !e.voided,
        href: `/expenses/${e.id}/edit`,
        // #257: never a bare total. Your exact share leads, labeled,
        // with the labeled total beneath; paid-but-not-in-split shows
        // only the labeled total. Ink/neutral: not a balance direction.
        amount: formatMoney(e.myShareInCents ?? e.amountInCents, e.currency),
        amountCaption:
          e.myShareInCents === null
            ? "total"
            : e.myShareInCents === e.amountInCents
              ? "your share · total"
              : "your share",
        subAmount:
          e.myShareInCents !== null && e.myShareInCents !== e.amountInCents
            ? `${formatMoney(e.amountInCents, e.currency)} total`
            : undefined,
        tile: true,
        voided: e.voided,
      })),
      ...results.actions.map(actionItem),
    ];
  }, [searching, trimmed, recents, results]);

  const sections = useMemo(() => {
    const out: { label: string; items: { item: Item; index: number }[] }[] = [];
    items.forEach((item, index) => {
      const last = out[out.length - 1];
      if (last?.label === item.section) last.items.push({ item, index });
      else out.push({ label: item.section, items: [{ item, index }] });
    });
    return out;
  }, [items]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setResults(null);
    setError(false);
    setLoading(false);
    requestSeq.current++;
    pillRef.current?.focus();
  }, []);

  const openOverlay = useCallback(() => {
    setRecents(parseRecentSearches(window.localStorage.getItem(RECENT_SEARCHES_KEY)));
    setOpen(true);
  }, []);

  // ⌘K / Ctrl+K anywhere in the logged-in app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else openOverlay();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close, openOverlay]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // The overlay never survives navigation (#118): if the route changes
  // under it (back button, a link the trap could not cover), close
  // silently — no focus restore, the pill on the new page is a
  // different element.
  const prevPathname = useRef(pathname);
  useEffect(() => {
    if (prevPathname.current === pathname) return;
    prevPathname.current = pathname;
    if (open) {
      setOpen(false);
      setQuery("");
      setResults(null);
      setError(false);
      setLoading(false);
      requestSeq.current++;
    }
  }, [pathname, open]);

  // Debounced server search; stale responses are dropped by sequence.
  useEffect(() => {
    if (!open || !searching) {
      setResults(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(false);
    const seq = ++requestSeq.current;
    const timer = window.setTimeout(() => {
      globalSearchAction(trimmed)
        .then((r) => {
          if (requestSeq.current !== seq) return;
          setResults(r);
          setLoading(false);
          setActiveIndex(0);
        })
        .catch(() => {
          if (requestSeq.current !== seq) return;
          setError(true);
          setLoading(false);
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [open, searching, trimmed]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Keep the active option visible while arrowing.
  useEffect(() => {
    if (!open) return;
    document
      .getElementById(`${LISTBOX_ID}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const select = useCallback(
    (item: Item) => {
      if (item.href?.startsWith("__recent__:")) {
        setQuery(item.href.slice("__recent__:".length));
        inputRef.current?.focus();
        return;
      }
      if (searching) {
        const next = addRecentSearch(
          parseRecentSearches(window.localStorage.getItem(RECENT_SEARCHES_KEY)),
          trimmed,
        );
        window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
      }
      setOpen(false);
      setQuery("");
      setResults(null);
      if (item.href === null) {
        // Scan receipt: trigger synchronously in this gesture handler.
        scanTrigger?.();
      } else {
        router.push(item.href);
      }
    },
    [router, scanTrigger, searching, trimmed],
  );

  const onInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      const item = items[activeIndex];
      if (item) {
        e.preventDefault();
        select(item);
      }
    }
  };

  // Dialog-level keys (#118): Tab trap and Escape live on the dialog so
  // they work from every focusable in the panel (input, Cancel, Clear,
  // no-results buttons), not only while the input is focused. Arrows
  // and Enter stay on the input above — Enter on a focused Cancel must
  // cancel, never select the active result.
  const onDialogKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      const focusables = panelRef.current?.querySelectorAll<HTMLElement>(
        "input, button:not([disabled])",
      );
      if (!focusables || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!panelRef.current?.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const clearRecents = () => {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
    setRecents([]);
    setActiveIndex(0);
    inputRef.current?.focus();
  };

  const noResults =
    searching && !loading && !error && results !== null && items.length === 0;

  // Capped sections say so (#121) instead of silently dropping matches.
  const sectionHint = (label: string): string | null => {
    if (!results) return null;
    if (label === "Friends" && results.hasMore.friends)
      return `Showing first ${SEARCH_CAPS.friends} — keep typing to narrow.`;
    if (label === "Groups" && results.hasMore.groups)
      return `Showing first ${SEARCH_CAPS.groups} — keep typing to narrow.`;
    if (label === "Expenses" && results.hasMore.expenses)
      return `Showing first ${SEARCH_CAPS.expenses} — keep typing to narrow.`;
    return null;
  };

  return (
    <>
      <button
        ref={pillRef}
        type="button"
        onClick={openOverlay}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Search friends, groups, and expenses"
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-neutral-300 bg-app px-3.5 text-left text-sm text-neutral-500 transition duration-150 hover:border-neutral-400 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:scale-[0.99] md:max-w-sm md:min-h-10"
      >
        <SearchIcon className="h-[18px] w-[18px] shrink-0" />
        <span className="min-w-0 flex-1 truncate">Search</span>
        <kbd className="hidden shrink-0 rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[11px] font-medium text-neutral-500 md:block">
          ⌘K
        </kbd>
      </button>

      {open &&
        // Portal to document.body (#118): rendered inside the sticky
        // header (z-20) the overlay was capped below the mobile tab
        // bar (z-30), which stayed undimmed and tappable. At body
        // level z-40 genuinely covers the tab bar and stays below the
        // scan/version overlays (z-50). Scan-trigger context survives
        // portals; the overlay only renders after a client-side open.
        createPortal(
        <div
          className="fixed inset-0 z-40 bg-black/40 motion-safe:animate-[search-fade_150ms_ease-out]"
          role="dialog"
          aria-modal="true"
          aria-label="Search"
          onKeyDown={onDialogKeyDown}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <style>{`@keyframes search-fade{from{opacity:0}to{opacity:1}}@keyframes search-pop{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}`}</style>
          <div
            ref={panelRef}
            className="mx-auto flex max-h-[100dvh] w-full flex-col bg-white shadow-xl motion-safe:animate-[search-pop_180ms_ease-out] md:mt-[10vh] md:max-h-[70vh] md:max-w-xl md:rounded-2xl"
          >
            <div className="flex items-center gap-2 border-b border-neutral-200 px-4">
              <SearchIcon className="h-5 w-5 shrink-0 text-neutral-400" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onInputKeyDown}
                role="combobox"
                aria-expanded={items.length > 0}
                aria-controls={LISTBOX_ID}
                aria-activedescendant={
                  items.length > 0 ? `${LISTBOX_ID}-option-${activeIndex}` : undefined
                }
                aria-autocomplete="list"
                aria-label="Search friends, groups, and expenses"
                placeholder="Search friends, groups, expenses…"
                className="h-14 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-neutral-400"
              />
              <button
                type="button"
                onClick={close}
                className="flex min-h-11 shrink-0 items-center rounded-lg px-2 text-sm font-semibold text-neutral-500 transition duration-150 hover:bg-neutral-100 hover:text-ink active:scale-[0.98] md:min-h-0"
              >
                Cancel
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
              {trimmed.length === 1 && (
                <p className="px-4 py-4 text-sm text-neutral-500">
                  Type at least {SEARCH_MIN_QUERY_LENGTH} characters to search.
                </p>
              )}

              {loading && (
                <div className="space-y-1 px-2 py-2" aria-label="Searching" role="status">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex min-h-[60px] items-center gap-3 px-2">
                      <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-neutral-100" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3.5 w-1/2 animate-pulse rounded bg-neutral-100" />
                        <div className="h-3 w-1/3 animate-pulse rounded bg-neutral-100" />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {error && !loading && (
                <p className="px-4 py-4 text-sm text-red-700" role="alert">
                  Search didn&rsquo;t work just now. Check your connection and try again.
                </p>
              )}

              {noResults && (
                <div className="px-4 py-4">
                  <p className="text-sm text-neutral-500">
                    Nothing matches &ldquo;{trimmed}&rdquo; in your friends, groups, or
                    expenses.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => select(actionItem({ kind: "add-expense", label: "+ Add expense", href: "/expenses/new" }))}
                      className="flex min-h-11 items-center rounded-full border border-neutral-300 px-4 text-sm font-semibold text-ink transition duration-150 hover:bg-neutral-100 active:scale-[0.98]"
                    >
                      + Add expense
                    </button>
                    <button
                      type="button"
                      onClick={() => select({ key: "invite", section: "Actions", label: "Invite a friend", href: "/friends" })}
                      className="flex min-h-11 items-center rounded-full border border-neutral-300 px-4 text-sm font-semibold text-ink transition duration-150 hover:bg-neutral-100 active:scale-[0.98]"
                    >
                      Invite a friend
                    </button>
                  </div>
                </div>
              )}

              {!loading && !error && items.length > 0 && (
                <ul id={LISTBOX_ID} role="listbox" aria-label="Search results" className="px-2 py-2">
                  {sections.map((section) => (
                    <li key={section.label} role="presentation">
                      <div className="flex items-center justify-between px-2 pb-1 pt-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                          {section.label}
                        </span>
                        {section.label === "Recent searches" && (
                          <button
                            type="button"
                            onClick={clearRecents}
                            className="flex min-h-11 items-center rounded px-1 text-xs font-semibold text-neutral-500 hover:text-ink md:min-h-0"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <ul role="group" aria-label={section.label}>
                        {section.items.map(({ item, index }) => (
                          <li
                            key={item.key}
                            id={`${LISTBOX_ID}-option-${index}`}
                            role="option"
                            aria-label={item.ariaLabel}
                            aria-selected={index === activeIndex}
                            onMouseEnter={() => setActiveIndex(index)}
                            onClick={() => select(item)}
                            className={clsx(
                              "flex min-h-[60px] cursor-pointer items-center gap-3 rounded-xl px-2 py-2 transition duration-150 active:scale-[0.99]",
                              index === activeIndex && "bg-brand-light",
                            )}
                          >
                            {item.avatarName ? (
                              <Avatar name={item.avatarName} seed={item.avatarSeed} size="balance" />
                            ) : item.badge ? (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-sm font-bold text-neutral-600">
                                {item.badge}
                              </span>
                            ) : (
                              // Same 36px leading slot as avatars/badges
                              // (#122) so every section's labels share
                              // one x-position; expenses get a tile.
                              <span
                                className={clsx(
                                  "flex h-9 w-9 shrink-0 items-center justify-center",
                                  item.tile && "rounded-xl bg-neutral-100 text-neutral-500",
                                )}
                              >
                                {item.href === null ? (
                                  <CameraIcon className="h-5 w-5 shrink-0 text-neutral-500" />
                                ) : item.edit ? (
                                  <PencilIcon className="h-[18px] w-[18px] shrink-0 text-neutral-500" />
                                ) : (
                                  <SearchIcon className="h-[18px] w-[18px] shrink-0 text-neutral-400" />
                                )}
                              </span>
                            )}
                            <span data-search-label className="min-w-0 flex-1">
                              <span className="block truncate text-base font-medium text-ink">
                                {item.label}
                              </span>
                              {item.sublabel && (
                                <span className="block truncate text-[13px] text-neutral-500">
                                  {item.sublabel}
                                </span>
                              )}
                            </span>
                            {item.amount && (
                              // Exact amount with currency code (rows can
                              // mix currencies); a size down on phones so
                              // the description keeps readable width
                              // (#122). Voided gets the house neutral
                              // line-through. Ink, never teal/orange: a
                              // share/total is not a balance direction.
                              // Caption + total line label the figure
                              // (#257) so it reconciles at a glance.
                              <span className="shrink-0 text-right">
                                <span
                                  className={clsx(
                                    "block text-sm font-semibold tabular-nums sm:text-base",
                                    item.voided ? "text-neutral-400 line-through" : "text-ink",
                                  )}
                                >
                                  {item.amount}
                                </span>
                                {item.amountCaption && (
                                  <span className="block text-[11px] leading-tight text-neutral-500">
                                    {item.amountCaption}
                                  </span>
                                )}
                                {item.subAmount && (
                                  <span
                                    className={clsx(
                                      "block text-[11px] leading-tight tabular-nums text-neutral-400",
                                      item.voided && "line-through",
                                    )}
                                  >
                                    {item.subAmount}
                                  </span>
                                )}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                      {sectionHint(section.label) && (
                        <p data-search-hasmore className="px-2 pb-1 pt-0.5 text-[13px] text-neutral-500">
                          {sectionHint(section.label)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {!searching && trimmed.length === 0 && (
                <p className="px-4 pb-4 text-[13px] text-neutral-400">
                  Search by friend or group name, or by expense description.
                </p>
              )}
            </div>
          </div>
        </div>,
        document.body,
        )}
    </>
  );
}
