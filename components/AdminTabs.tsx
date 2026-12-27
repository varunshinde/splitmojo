"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";

const TABS = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/groups", label: "Groups" },
  { href: "/admin/activity", label: "Activity" },
  { href: "/admin/security", label: "Security" },
  { href: "/admin/flags", label: "Feature flags" },
  { href: "/admin/feedback", label: "Feedback" },
  { href: "/admin/demo", label: "Demo data" },
  { href: "/admin/audit", label: "Audit log" },
];

export function AdminTabs() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-wrap gap-1 border-b border-neutral-200 pb-px">
      {TABS.map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname === tab.href || pathname.startsWith(tab.href + "/");
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={clsx(
              "rounded-t-lg px-3.5 py-2 text-sm font-medium",
              active ? "bg-raised text-brand-dark shadow-sm ring-1 ring-neutral-200" : "text-neutral-500 hover:bg-neutral-100 hover:text-ink",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
