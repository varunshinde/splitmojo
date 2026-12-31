"use client";

import { useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import {
  currencyInfo, isSupportedCurrency, POPULAR_CURRENCY_CODES, SUPPORTED_CURRENCIES,
  type CurrencyInfo,
} from "@/lib/currency";

/** Searchable currency picker (#185) limited to currencies balances
 *  can convert between (ux-audit #100). Search matches code, name, or
 *  symbol ("yen", "JP", "¥" all find JPY); popular currencies sit above
 *  the full A-Z list. The chosen code always rides a real hidden form
 *  field, so the form submits the shown value even before hydration —
 *  search is progressive enhancement, never the source of truth. A
 *  legacy unsupported current value stays visible so opening a form
 *  never silently rewrites it; the server rejects it with a form error
 *  until a supported one is picked. Rows are 44px; full keyboard
 *  support (arrows, Enter, Esc) on the search field. */
export function CurrencySelect({
  id,
  name,
  value,
  defaultValue,
  onChange,
  disabled,
  className = "",
  align = "left",
}: {
  id: string;
  /** Form field name; omit for a purely controlled picker (settle). */
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (code: string) => void;
  disabled?: boolean;
  className?: string;
  /** Which edge the dropdown panel hangs from (right for the narrow
   *  currency column beside the amount field). */
  align?: "left" | "right";
}) {
  const [internal, setInternal] = useState(defaultValue ?? "USD");
  const current = value ?? internal;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const currentInfo = currencyInfo(current);
  const currentLabel = currentInfo
    ? `${currentInfo.code} — ${currentInfo.name}`
    : `${current} (unsupported)`;

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const matches = SUPPORTED_CURRENCIES.filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.symbol.trim().toLowerCase().includes(q),
      );
      return [{ label: null as string | null, items: [...matches] }];
    }
    const popular = POPULAR_CURRENCY_CODES
      .map((code) => currencyInfo(code))
      .filter((c): c is CurrencyInfo => !!c);
    const rest = SUPPORTED_CURRENCIES
      .filter((c) => !(POPULAR_CURRENCY_CODES as readonly string[]).includes(c.code))
      .sort((a, b) => a.code.localeCompare(b.code));
    return [
      { label: "Popular", items: popular },
      { label: "All currencies", items: [...rest] },
    ];
  }, [query]);

  const flat = sections.flatMap((section) => section.items);

  function choose(code: string) {
    setInternal(code);
    onChange?.(code);
    setOpen(false);
    setQuery("");
    buttonRef.current?.focus();
  }

  function openPanel() {
    if (disabled) return;
    setQuery("");
    setHighlight(Math.max(0, flat.findIndex((c) => c.code === current)));
    setOpen(true);
  }

  function onSearchKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((h) => Math.min(h + 1, flat.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = flat[highlight];
      if (picked) choose(picked.code);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  let flatIndex = -1;

  return (
    <div className={clsx("relative", className)}>
      {name && !disabled && <input type="hidden" name={name} value={current} />}
      <button
        ref={buttonRef}
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={currentLabel}
        aria-label={currentLabel}
        onClick={() => (open ? setOpen(false) : openPanel())}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            openPanel();
          }
        }}
        className={clsx(
          "flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-left text-base text-ink",
          "outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/30",
          disabled && "cursor-not-allowed bg-neutral-50 text-neutral-400",
        )}
      >
        <span className="min-w-0 truncate">
          <span className="font-semibold">{current}</span>
          {currentInfo ? (
            <span className="text-neutral-500"> — {currentInfo.name}</span>
          ) : (
            <span className="text-neutral-500"> (unsupported)</span>
          )}
        </span>
        <span aria-hidden="true" className="shrink-0 text-neutral-400">▾</span>
      </button>

      {open && (
        <>
          <div
            aria-hidden="true"
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
          />
          <div
            className={clsx(
              "absolute z-50 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-neutral-200 bg-white p-2 shadow-xl",
              align === "right" ? "right-0" : "left-0",
            )}
          >
            <label htmlFor={`${id}-search`} className="sr-only">
              Search currencies
            </label>
            <input
              id={`${id}-search`}
              type="search"
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setHighlight(0);
              }}
              onKeyDown={onSearchKeyDown}
              placeholder="Search code, name, or symbol"
              className="min-h-11 w-full rounded-xl border border-neutral-200 px-3 text-base text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
            />
            <div
              role="listbox"
              aria-label="Currencies"
              aria-activedescendant={flat[highlight] ? `${id}-option-${flat[highlight].code}` : undefined}
              className="mt-1 max-h-72 overflow-y-auto"
            >
              {!isSupportedCurrency(current) && !query && (
                <div className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-neutral-500">
                  <span className="w-12 shrink-0 font-semibold">{current}</span>
                  <span className="min-w-0 flex-1 truncate">Unsupported — pick a currency below</span>
                </div>
              )}
              {sections.map((section) => (
                <div key={section.label ?? "results"}>
                  {section.label && (
                    <p className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                      {section.label}
                    </p>
                  )}
                  {section.items.map((currency) => {
                    flatIndex += 1;
                    const index = flatIndex;
                    const selected = currency.code === current;
                    return (
                      <button
                        key={currency.code}
                        type="button"
                        id={`${id}-option-${currency.code}`}
                        role="option"
                        aria-selected={selected}
                        onMouseEnter={() => setHighlight(index)}
                        onClick={() => choose(currency.code)}
                        className={clsx(
                          "flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm",
                          index === highlight ? "bg-brand-light/60" : "bg-white",
                          selected ? "font-semibold text-ink" : "text-neutral-700",
                        )}
                      >
                        <span className="w-12 shrink-0 font-semibold">{currency.code}</span>
                        <span className="min-w-0 flex-1 truncate">{currency.name}</span>
                        <span className="shrink-0 tabular-nums text-neutral-400">
                          {currency.symbol.trim()}
                        </span>
                        {selected && <span aria-hidden="true" className="shrink-0 text-brand">✓</span>}
                      </button>
                    );
                  })}
                </div>
              ))}
              {flat.length === 0 && (
                <p className="px-2 py-3 text-sm text-neutral-500">
                  No currency matches “{query}”.
                </p>
              )}
            </div>
            <p className="sr-only" aria-live="polite">
              {currentLabel} selected
            </p>
          </div>
        </>
      )}
    </div>
  );
}
