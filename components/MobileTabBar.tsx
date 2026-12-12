"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import type { ReactNode } from "react";

// Mobile bottom tab bar (below md): the thumb-first primary navigation.
// Home / Friends / Add / Groups / Activity, with Add as a raised filled
// brand circle in the center. Desktop keeps the sidebar nav instead.
// Each tab flips to its active treatment the moment it is tapped
// (useLinkStatus pending state, same pattern as NavLinks) so navigation
// never feels dead while the destination renders.

type Tab = { href: string; label: string; icon: ReactNode; center?: boolean };

const iconProps = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  viewBox: "0 0 24 24",
  "aria-hidden": true,
} as const;

const TABS: Tab[] = [
  {
    href: "/dashboard",
    label: "Home",
    icon: (
      <svg {...iconProps} className="h-6 w-6">
        <path d="M4 11.5 12 4l8 7.5" />
        <path d="M6 9.8V20h12V9.8" />
        <path d="M10 20v-4.5h4V20" />
      </svg>
    ),
  },
  {
    href: "/friends",
    label: "Friends",
    icon: (
      <svg {...iconProps} className="h-6 w-6">
        <circle cx="9" cy="8" r="3.5" />
        <path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
        <path d="M15.8 5.1a3.5 3.5 0 0 1 0 5.9" />
        <path d="M17.3 15.4c1.8.7 2.9 2.3 3.2 4.6" />
      </svg>
    ),
  },
  {
    href: "/expenses/new",
    label: "Add",
    center: true,
    icon: (
      <svg {...iconProps} strokeWidth={2.2} className="h-6 w-6">
        <path d="M12 5v14M5 12h14" />
      </svg>
    ),
  },
  {
    href: "/groups",
    label: "Groups",
    icon: (
      <svg {...iconProps} className="h-6 w-6">
        <path d="M12 3.5 21 8.5l-9 5-9-5 9-5Z" />
        <path d="m3.8 13.2 8.2 4.6 8.2-4.6" />
      </svg>
    ),
  },
  {
    href: "/activity",
    label: "Activity",
    icon: (
      <svg {...iconProps} className="h-6 w-6">
        <path d="M3 12h4l2.5-6.5 4 13L16 12h5" />
      </svg>
    ),
  },
];

// Inner content lives in a descendant of Link so useLinkStatus can report
// the pending navigation. Pending borrows the active colors plus a pulse;
// it clears when navigation commits and pathname takes over.
function TabContent({ tab, active }: { tab: Tab; active: boolean }) {
  const { pending } = useLinkStatus();
  if (tab.center) {
    return (
      <span className="flex h-full flex-col items-center justify-end gap-1 pb-2">
        <span
          className={clsx(
            "-mt-6 flex h-12 w-12 items-center justify-center rounded-full text-white shadow-md ring-4 ring-white transition duration-150 active:scale-95",
            active || pending ? "bg-brand-dark" : "bg-brand",
            pending && !active && "animate-pulse",
          )}
        >
          {tab.icon}
        </span>
        <span
          className={clsx(
            "text-[11px] font-medium leading-none",
            active || pending ? "text-brand-dark" : "text-neutral-500",
          )}
        >
          {tab.label}
        </span>
      </span>
    );
  }
  return (
    <span
      className={clsx(
        "flex h-full min-h-[52px] flex-col items-center justify-center gap-1 py-1.5 transition duration-150 active:scale-95",
        active || pending ? "text-brand-dark" : "text-neutral-500",
        pending && !active && "animate-pulse",
      )}
    >
      {tab.icon}
      <span className="text-[11px] font-medium leading-none">{tab.label}</span>
    </span>
  );
}

export function MobileTabBar() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <div className="mx-auto flex h-[60px] max-w-xl items-stretch px-1">
        {TABS.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(tab.href + "/");
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className="min-w-0 flex-1"
            >
              <TabContent tab={tab} active={active} />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
