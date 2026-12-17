"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";

export interface SpentWithOption {
  href: string;
  label: string;
  sublabel: string;
  selected: boolean;
}

/**
 * Searchable single-select for the Insights "Spent with" lens (#124):
 * Everyone, a group, or a person. Selection is a URL, so refresh and
 * the back button preserve the view. Picker mandate: searchable, not
 * a native select; every row is a 44px+ target.
 */
export function SpentWithPicker({
  currentLabel,
  options,
}: {
  currentLabel: string;
  options: SpentWithOption[];
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const visible = q
    ? options.filter((option) => `${option.label} ${option.sublabel}`.toLowerCase().includes(q))
    : options;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-left text-sm font-semibold text-ink shadow-sm transition hover:border-neutral-300 sm:w-auto sm:min-w-56"
      >
        <span className="shrink-0 font-medium text-neutral-500">Spent with</span>
        <span className="min-w-0 flex-1 truncate">{currentLabel}</span>
        <span aria-hidden="true" className="shrink-0 text-neutral-400">▾</span>
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-neutral-200 bg-white p-2 shadow-xl">
          <label className="sr-only" htmlFor="spent-with-search">Search people and groups</label>
          <input
            id="spent-with-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search people and groups"
            className="mb-2 h-11 w-full rounded-lg border border-neutral-200 px-3 text-sm outline-none focus:border-brand"
          />
          <div role="listbox" aria-label="Spent with" className="max-h-72 overflow-y-auto">
            {visible.length === 0 ? (
              <p className="px-2 py-3 text-sm text-neutral-500">No matches.</p>
            ) : (
              visible.map((option) => (
                <Link
                  key={option.href}
                  href={option.href}
                  role="option"
                  aria-selected={option.selected}
                  onClick={() => setOpen(false)}
                  className={clsx(
                    "flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5 transition hover:bg-neutral-50",
                    option.selected && "bg-brand-light",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{option.label}</span>
                    <span className="block truncate text-xs text-neutral-500">{option.sublabel}</span>
                  </span>
                  {option.selected && <span aria-hidden="true" className="shrink-0 font-bold text-brand">✓</span>}
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
