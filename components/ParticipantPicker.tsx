"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { Avatar } from "./Avatar";

export interface PickerPerson {
  id: string;
  name: string;
  email?: string;
  note?: string;
}

/**
 * One searchable multi-select for people, used by expense and group
 * invite flows. Desktop gets a dropdown panel; phones get the same
 * panel as a bottom sheet. Selection is immediate, chips stay visible,
 * and optional hidden inputs preserve the existing form contract.
 */
export function ParticipantPicker({
  label,
  people,
  selectedIds,
  onChange,
  placeholder = "Select people",
  name,
  emptyText,
  selectAllLabel = "Select all",
}: {
  label: string;
  people: PickerPerson[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  name?: string;
  emptyText?: string;
  selectAllLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const reactId = useId().replace(/:/g, "");
  const labelId = `picker-label-${reactId}`;
  const panelId = `picker-panel-${reactId}`;
  const listboxId = `picker-listbox-${reactId}`;

  const selected = useMemo(
    () => people.filter((person) => selectedIds.includes(person.id)),
    [people, selectedIds],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((person) =>
      [person.name, person.email ?? "", person.note ?? ""].some((value) => value.toLowerCase().includes(q)),
    );
  }, [people, query]);

  function close(returnFocus = false) {
    setOpen(false);
    setQuery("");
    if (returnFocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(true);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    if (window.innerWidth < 768) document.body.style.overflow = "hidden";
    if (window.innerWidth >= 768) searchRef.current?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  function toggle(id: string) {
    onChange(selectedIds.includes(id) ? selectedIds.filter((value) => value !== id) : [...selectedIds, id]);
  }

  function selectFiltered() {
    onChange([...new Set([...selectedIds, ...filtered.map((person) => person.id)])]);
  }

  const triggerLabel = selected.length
    ? `${label}: ${selected.map((person) => person.name).join(", ")}. Add or remove people`
    : `${label}: ${placeholder}`;

  return (
    <div>
      <span id={labelId} className="mb-1 block text-sm font-medium text-neutral-700">
        {label}
      </span>
      <div ref={rootRef} className="relative">
        {name && selectedIds.map((id) => <input key={id} type="hidden" name={name} value={id} />)}
        <div
          className={clsx(
            "flex min-h-12 flex-wrap items-center gap-1.5 rounded-xl border bg-white p-1.5 transition",
            open ? "border-brand ring-2 ring-brand/25" : "border-neutral-300 hover:border-neutral-400",
            people.length === 0 && "bg-neutral-50",
          )}
        >
          {selected.map((person) => (
            <span
              key={person.id}
              className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-neutral-100 py-0.5 pl-1.5 pr-0.5 text-sm font-medium text-ink"
            >
              <Avatar name={person.name} seed={person.email} size="sm" />
              <span className="max-w-36 truncate">{person.name}</span>
              <button
                type="button"
                aria-label={`Remove ${person.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  toggle(person.id);
                }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-500 transition hover:bg-white hover:text-ink active:scale-95"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>
            </span>
          ))}
          <button
            ref={triggerRef}
            type="button"
            disabled={people.length === 0}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={panelId}
            aria-labelledby={labelId}
            aria-label={triggerLabel}
            onClick={() => (open ? close() : setOpen(true))}
            className="flex min-h-11 min-w-32 flex-1 items-center justify-between gap-2 rounded-lg px-2 text-left text-base text-neutral-500 outline-none transition hover:bg-neutral-50 focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed md:text-sm"
          >
            <span className="truncate">{selected.length ? "Add people" : placeholder}</span>
            <svg
              viewBox="0 0 24 24"
              className={clsx("h-4 w-4 shrink-0 text-neutral-400 transition-transform", open && "rotate-180")}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        </div>

        {open && (
          <>
            <button
              type="button"
              aria-label={`Close ${label}`}
              onClick={() => close(true)}
              className="fixed inset-0 z-40 cursor-default bg-black/30 md:hidden"
            />
            <div
              id={panelId}
              role="dialog"
              aria-label={label}
              className="fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl md:absolute md:inset-x-0 md:bottom-auto md:top-[calc(100%+0.5rem)] md:max-h-[27rem] md:rounded-2xl md:border md:border-neutral-200 md:shadow-xl"
            >
              <div className="border-b border-neutral-100 px-4 pb-3 pt-4 md:pt-3">
                <div className="mb-3 flex items-center justify-between gap-3 md:hidden">
                  <h2 className="text-lg font-semibold text-ink">{label}</h2>
                  <button
                    type="button"
                    onClick={() => close(true)}
                    aria-label={`Close ${label}`}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-100 text-neutral-600 active:scale-95"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </button>
                </div>
                <label className="sr-only" htmlFor={`${panelId}-search`}>
                  Search people
                </label>
                <input
                  ref={searchRef}
                  id={`${panelId}-search`}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      optionRefs.current[0]?.focus();
                    }
                  }}
                  placeholder="Search by name or email"
                  className="h-12 w-full rounded-xl border border-neutral-300 bg-neutral-50 px-3 text-base text-ink outline-none placeholder:text-neutral-400 focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/25 md:h-10 md:text-sm"
                />
                {selected.length > 0 && (
                  <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1" aria-label="Selected people">
                    {selected.map((person) => (
                      <span key={person.id} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-light py-1 pl-1 pr-2.5 text-xs font-semibold text-brand-dark">
                        <Avatar name={person.name} seed={person.email} size="sm" />
                        {person.name}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex items-center justify-between text-sm">
                  <span className="text-neutral-500">
                    {selected.length} selected
                  </span>
                  <span className="flex gap-1">
                    <button type="button" onClick={selectFiltered} className="min-h-11 rounded-lg px-2 font-semibold text-brand-dark hover:bg-brand-light active:scale-95 md:min-h-8">
                      {query ? "Select shown" : selectAllLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange([])}
                      disabled={selected.length === 0}
                      className="min-h-11 rounded-lg px-2 font-semibold text-neutral-500 hover:bg-neutral-100 active:scale-95 disabled:opacity-40 md:min-h-8"
                    >
                      Clear
                    </button>
                  </span>
                </div>
              </div>

              <div id={listboxId} role="listbox" aria-multiselectable="true" aria-labelledby={labelId} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
                {filtered.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-neutral-500">No one matches “{query}”.</p>
                ) : (
                  filtered.map((person, index) => {
                    const isSelected = selectedIds.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        ref={(node) => {
                          optionRefs.current[index] = node;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => toggle(person.id)}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowDown") {
                            event.preventDefault();
                            optionRefs.current[index + 1]?.focus();
                          }
                          if (event.key === "ArrowUp") {
                            event.preventDefault();
                            if (index === 0) searchRef.current?.focus();
                            else optionRefs.current[index - 1]?.focus();
                          }
                        }}
                        className={clsx(
                          "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left outline-none transition active:bg-neutral-100 focus-visible:bg-brand-light/60",
                          isSelected ? "bg-brand-light/50" : "hover:bg-neutral-50",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={clsx(
                            "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
                            isSelected ? "border-brand bg-brand text-onbrand" : "border-neutral-300 bg-white text-transparent",
                          )}
                        >
                          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m5 12 4 4L19 6" />
                          </svg>
                        </span>
                        <Avatar name={person.name} seed={person.email} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="min-w-0 truncate font-medium text-ink">{person.name}</span>
                            {person.note && (
                              <span className="shrink-0 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold text-neutral-600">
                                {person.note}
                              </span>
                            )}
                          </span>
                          {person.email && (
                            <span className="block truncate text-xs text-neutral-500">{person.email}</span>
                          )}
                        </span>
                        {isSelected && <span className="shrink-0 text-xs font-semibold text-brand-dark">Selected</span>}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="border-t border-neutral-100 bg-white px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 md:pb-3">
                <button
                  type="button"
                  onClick={() => close(true)}
                  className="min-h-12 w-full rounded-xl bg-brand px-5 font-semibold text-onbrand transition hover:bg-brand-dark active:scale-[0.99] md:ml-auto md:block md:min-h-10 md:w-auto"
                >
                  Done{selected.length ? ` (${selected.length})` : ""}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      {people.length === 0 && emptyText && <p className="mt-1.5 text-sm text-neutral-500">{emptyText}</p>}
    </div>
  );
}
