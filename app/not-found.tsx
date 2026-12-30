import type { Metadata } from "next";
import Link from "next/link";
import { CoinDisc } from "@/components/Coins";
import { buttonClass } from "@/components/ui/ui";
import { getCurrentUser } from "@/lib/auth";

// Branded 404 (#179): a mistyped or stale link lands on a page that
// says what happened and offers a way onward, instead of the bare
// framework default. Session-aware (#326): a signed-in user is never
// offered "Log in" under their own account menu — they get dashboard
// and groups doors; signed-out visitors keep Go home + Log in.
// getCurrentUser is cache()-wrapped and the root layout already
// resolved it this request; a lookup failure falls back to signed-out
// copy rather than breaking the 404.
export const metadata: Metadata = { title: "Page not found · SplitMojo" };

export default async function NotFound() {
  const user = await getCurrentUser().catch(() => null);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center">
      <CoinDisc fraction={null} size={96} ariaLabel="Settled coin: this page could not be found." />
      <h1 className="mt-6 text-3xl font-black tracking-tight">Page not found</h1>
      <p className="mt-2 text-neutral-600">
        This page doesn&rsquo;t exist — the link may have moved, or the item it pointed to was deleted.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {user ? (
          <>
            <Link href="/dashboard" className={buttonClass("primary", "px-6 py-3")}>
              Go to dashboard
            </Link>
            <Link href="/groups" className={buttonClass("secondary", "px-6 py-3")}>
              View groups
            </Link>
          </>
        ) : (
          <>
            <Link href="/" className={buttonClass("primary", "px-6 py-3")}>
              Go home
            </Link>
            <Link href="/login" className={buttonClass("secondary", "px-6 py-3")}>
              Log in
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
