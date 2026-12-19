"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Avatar } from "./Avatar";
import { ThemeToggle } from "./ThemeToggle";

/* Account (avatar) menu (#216). Replaces the native <details>, which
   never closed on outside click, Escape, or navigation. Same dismissal
   pattern as DesktopAddMenu: outside mousedown closes, Escape closes
   and returns focus to the avatar, any navigation closes. Theme lives
   here icon-only on phone; on desktop it sits in the header itself. */
export function AccountMenu({
  name,
  email,
  isPro,
  isAdmin,
  logoutAction,
}: {
  name: string;
  email: string;
  isPro: boolean;
  isAdmin: boolean;
  logoutAction: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const linkClass =
    "flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-100 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-0 md:min-w-0"
      >
        <Avatar name={name} seed={email} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-56 rounded-xl border border-neutral-200 bg-white p-2 shadow-lg">
          <div className="px-2 py-1.5">
            <div className="text-sm font-semibold">{name}{isPro ? " · Pro" : ""}</div>
            <div className="truncate text-xs text-neutral-500">{email}</div>
          </div>
          {/* Phone only: desktop has the theme control in the header. */}
          <div className="px-2 py-1.5 md:hidden">
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-400">Theme</div>
            <ThemeToggle compact iconsOnly />
          </div>
          <Link href="/settings" className={linkClass} onClick={() => setOpen(false)}>Settings</Link>
          <Link href="/insights" className={linkClass} onClick={() => setOpen(false)}>Insights</Link>
          <Link href="/feedback" className={linkClass} onClick={() => setOpen(false)}>Feedback</Link>
          {isAdmin && (
            <Link href="/admin" className="flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm font-medium text-brand-dark hover:bg-brand-light md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" onClick={() => setOpen(false)}>Admin panel</Link>
          )}
          <Link href="/activity" className={linkClass} onClick={() => setOpen(false)}>Activity</Link>
          <form action={logoutAction}>
            <button type="submit" className="flex min-h-11 w-full items-center rounded-lg px-2 py-1.5 text-left text-sm text-red-700 hover:bg-red-50 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Log out</button>
          </form>
        </div>
      )}
    </div>
  );
}
