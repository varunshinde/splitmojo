"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import { Button } from "./ui/ui";
import { CameraIcon, ScanReceiptButton } from "./ScanReceipt";

/* The Add chooser: "Scan receipt" (camera-first, listed first) or
   "Add expense" (manual form). Desktop header gets a dropdown; the
   mobile center tab opens a bottom sheet with two large thumb
   targets. Page-level scan/add pairs live in ScanActionCluster. */

function PlusIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const menuRowClass =
  "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition duration-150 hover:bg-neutral-100 active:scale-[0.99]";

export function DesktopAddMenu() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [pathname]);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open ]);

  return (
    <div ref={rootRef} className="relative hidden md:block">
      <Button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        + Add expense
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-lg">
          <ScanReceiptButton className={menuRowClass} onBeforeOpen={() => setOpen(false)}>
            <CameraIcon className="h-5 w-5 shrink-0 text-brand" />
            <span>
              <span className="block text-sm font-semibold text-ink">Scan receipt</span>
              <span className="block text-xs text-neutral-500">Photo first — we read the bill</span>
            </span>
          </ScanReceiptButton>
          <Link href="/expenses/new" role="menuitem" className={menuRowClass} onClick={() => setOpen(false)}>
            <PlusIcon className="h-5 w-5 shrink-0 text-brand" />
            <span>
              <span className="block text-sm font-semibold text-ink">Add expense</span>
              <span className="block text-xs text-neutral-500">Type it in yourself</span>
            </span>
          </Link>
        </div>
      )}
    </div>
  );
}

export function MobileAddTab() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const active = pathname.startsWith("/expenses/new");
  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open ]);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Add expense"
        onClick={() => setOpen(true)}
        className="min-w-0 flex-1"
      >
        <span className="flex h-full flex-col items-center justify-end gap-1 pb-2">
          <span
            className={clsx(
              "-mt-6 flex h-12 w-12 items-center justify-center rounded-full text-onbrand shadow-md ring-4 ring-white transition duration-150 active:scale-95",
              active || open ? "bg-brand-dark" : "bg-brand",
            )}
          >
            <PlusIcon className="h-6 w-6" />
          </span>
          <span className={clsx("text-[11px] font-medium leading-none", active || open ? "text-brand-dark" : "text-neutral-500")}>
            Add
          </span>
        </span>
      </button>
      {open &&
        // Portal to body (#216 verifier): the tab bar's backdrop-blur
        // makes it the containing block for fixed descendants, so an
        // in-tree inset-0 covered only the 60px bar and backdrop taps
        // never closed the sheet.
        createPortal(
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Add expense">
          <button type="button" aria-label="Close" className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-neutral-200" aria-hidden="true" />
            <div className="space-y-2">
              <ScanReceiptButton
                className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl bg-brand px-4 py-3 text-left text-onbrand transition duration-150 active:scale-[0.99]"
                onBeforeOpen={() => setOpen(false)}
              >
                <CameraIcon className="h-7 w-7 shrink-0" />
                <span>
                  <span className="block font-semibold">Scan receipt</span>
                  <span className="block text-sm text-onbrand/80">Snap the bill — we read the total and items</span>
                </span>
              </ScanReceiptButton>
              <Link
                href="/expenses/new"
                onClick={() => setOpen(false)}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3 transition duration-150 active:scale-[0.99]"
              >
                <PlusIcon className="h-7 w-7 shrink-0 text-brand" />
                <span>
                  <span className="block font-semibold text-ink">Add expense</span>
                  <span className="block text-sm text-neutral-500">Type it in yourself</span>
                </span>
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex min-h-11 w-full items-center justify-center rounded-2xl px-4 py-2.5 font-semibold text-neutral-600 transition duration-150 hover:bg-app active:scale-[0.99]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body,
        )}
    </>
  );
}
