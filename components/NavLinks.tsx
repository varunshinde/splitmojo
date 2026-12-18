"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";

const ITEMS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/activity", label: "Activity" },
  { href: "/friends", label: "Friends" },
  { href: "/groups", label: "Groups" },
  { href: "/insights", label: "Insights" },
  { href: "/feedback", label: "Feedback" },
  { href: "/settings", label: "Settings" },
];

// Visual treatment lives on the inner span so useLinkStatus (which must run
// in a descendant of Link) can flip the item to its pending look the moment
// it is clicked — before the destination page has rendered. Pending uses the
// active colors plus a pulse; it clears on its own when navigation commits
// and the pathname-driven active state takes over.
function NavItemLabel({ label, active }: { label: string; active: boolean }) {
  const { pending } = useLinkStatus();
  return (
    <span
      className={clsx(
        "block rounded-lg px-3 py-2 text-sm font-medium transition duration-150 active:scale-[0.97]",
        active || pending
          ? "bg-brand-light text-brand-dark"
          : "text-neutral-600 hover:bg-neutral-100 hover:text-ink",
        pending && !active && "animate-pulse",
      )}
    >
      {label}
    </span>
  );
}

export function NavLinks({ vertical = false, isAdmin = false }: { vertical?: boolean; isAdmin?: boolean }) {
  const pathname = usePathname();
  const items = isAdmin ? [...ITEMS, { href: "/admin", label: "Admin" }] : ITEMS;
  return (
    <nav className={clsx(vertical ? "flex flex-col gap-1" : "flex flex-wrap gap-1")}>
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
            <NavItemLabel label={item.label} active={active} />
          </Link>
        );
      })}
    </nav>
  );
}
