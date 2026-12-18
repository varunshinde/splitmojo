import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { getCurrentUser } from "@/lib/auth";
import { logoutAction } from "./auth-actions";
import { Avatar } from "@/components/Avatar";
import { LogoMark } from "@/components/LogoMark";
import { ThemeToggle } from "@/components/ThemeToggle";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { headers } from "next/headers";
import { NavLinks } from "@/components/NavLinks";
import { MobileTabBar } from "@/components/MobileTabBar";
import { DesktopAddMenu } from "@/components/AddExpenseMenu";
import { GlobalSearch } from "@/components/GlobalSearch";
import { ScanProvider } from "@/components/ScanReceipt";
import { VersionCheck } from "@/components/VersionCheck";
import { BUILD_ID } from "@/lib/version";
import { buttonClass } from "@/components/ui/ui";

export const metadata: Metadata = { title: "SplitMojo", description: "SplitMojo — split expenses with friends and groups" };

// viewportFit cover lets the mobile tab bar pad itself with
// env(safe-area-inset-bottom) so it clears the home indicator.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1316" },
  ],
};

function Logo({ href }: { href: string }) {
  return (
    <Link href={href} aria-label="SplitMojo home" className="flex min-h-11 min-w-11 items-center gap-2 rounded-lg text-lg font-bold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-0 md:min-w-0">
      <LogoMark className="h-8 w-8 shrink-0 text-white" />
      <span className="hidden min-[480px]:inline">SplitMojo</span>
    </Link>
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser().catch(() => null);
  // CSP is nonce-based (proxy.ts): the pre-paint theme script needs
  // the per-request nonce or the browser blocks it (#155 verifier).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Apply the saved/system theme before first paint (#155):
            no flash of the wrong theme, ever. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-app text-ink antialiased">
        {!user ? (
          <>
            <header className="border-b border-neutral-200 bg-white">
              <div className="mx-auto flex max-w-6xl items-center justify-between p-3">
                <Logo href="/" />
                <div className="flex items-center gap-2">
                  <Link href="/login" className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-semibold text-brand hover:bg-brand-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-0">Log in</Link>
                  <Link href="/signup" className={buttonClass()}>Sign up free</Link>
                </div>
              </div>
            </header>
            <main className="mx-auto max-w-6xl p-4">{children}</main>
          </>
        ) : (
          <ScanProvider>
            <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white">
              <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 md:p-3">
                <Logo href="/dashboard" />
                <GlobalSearch />
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <Link href="/settle" className={buttonClass("secondary")}>Settle up</Link>
                  <DesktopAddMenu />
                  <details className="group relative">
                    <summary className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-0 md:min-w-0 [&::-webkit-details-marker]:hidden">
                      <Avatar name={user.name} seed={user.email} />
                    </summary>
                    <div className="absolute right-0 mt-2 w-56 rounded-xl border border-neutral-200 bg-white p-2 shadow-lg">
                      <div className="px-2 py-1.5">
                        <div className="text-sm font-semibold">{user.name}{user.isPro ? " · Pro" : ""}</div>
                        <div className="truncate text-xs text-neutral-500">{user.email}</div>
                      </div>
                      <div className="px-2 py-1.5">
                        <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-400">Theme</div>
                        <ThemeToggle compact />
                      </div>
                      <Link href="/settings" className="flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-100 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Settings</Link>
                      <Link href="/insights" className="flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-100 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Insights</Link>
                      <Link href="/feedback" className="flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-100 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Feedback</Link>
                      {user.isAdmin && (
                        <Link href="/admin" className="flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm font-medium text-brand-dark hover:bg-brand-light md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Admin panel</Link>
                      )}
                      <Link href="/activity" className="flex min-h-11 items-center rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-100 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Activity</Link>
                      <form action={logoutAction}>
                        <button type="submit" className="flex min-h-11 w-full items-center rounded-lg px-2 py-1.5 text-left text-sm text-red-700 hover:bg-red-50 md:min-h-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Log out</button>
                      </form>
                    </div>
                  </details>
                </div>
              </div>
            </header>
            <div className="mx-auto flex max-w-6xl gap-6 p-4 pb-28 md:pb-4">
              <aside className="sticky top-24 hidden h-fit w-52 shrink-0 md:block">
                <div className="mb-4 flex items-center gap-3 rounded-2xl border border-neutral-200/80 bg-white p-3">
                  <Avatar name={user.name} seed={user.email} />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{user.name}</div>
                    <div className="truncate text-xs text-neutral-500">{user.isPro ? "Pro account" : "Free account"}</div>
                  </div>
                </div>
                <NavLinks vertical isAdmin={user.isAdmin} />
              </aside>
              <main className="min-w-0 flex-1">{children}</main>
            </div>
            <MobileTabBar />
            <VersionCheck buildId={BUILD_ID} />
          </ScanProvider>
        )}
      </body>
    </html>
  );
}
