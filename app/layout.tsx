import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { getCurrentUser } from "@/lib/auth";
import { logoutAction } from "./auth-actions";
import { Avatar } from "@/components/Avatar";
import { LogoMark } from "@/components/LogoMark";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AccountMenu } from "@/components/AccountMenu";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { headers } from "next/headers";
import { NavLinks } from "@/components/NavLinks";
import { MobileTabBar } from "@/components/MobileTabBar";
import { DesktopAddMenu } from "@/components/AddExpenseMenu";
import { GlobalSearch } from "@/components/GlobalSearch";
import { ScanProvider } from "@/components/ScanReceipt";
import { VersionCheck } from "@/components/VersionCheck";
import { TimeZoneSync } from "@/components/TimeZoneSync";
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
              <div className="mx-auto flex max-w-6xl items-center justify-between px-2 py-3 min-[390px]:p-3">
                <Logo href="/" />
                <div className="flex items-center gap-1 min-[390px]:gap-2">
                  {/* Icon-only theme control on public pages too:
                      the stored choice already applied here, so
                      visitors need a way to change it without
                      logging in. Same shared control as post-login. */}
                  <span className="max-[389px]:[&>div]:p-0.5"><ThemeToggle iconsOnly /></span>
                  <Link href="/login" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-1 py-2 text-sm font-semibold text-brand hover:bg-brand-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand min-[390px]:px-2 sm:px-3 md:min-h-0">Log in</Link>
                  <Link href="/signup" className={buttonClass("primary", "whitespace-nowrap px-2! min-[390px]:px-3! sm:px-4!")}><span className="min-[390px]:hidden">Sign up</span><span className="hidden min-[390px]:inline">Sign up free</span></Link>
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
                  <div className="hidden md:block">
                    <ThemeToggle iconsOnly />
                  </div>
                  <AccountMenu name={user.name} email={user.email} isPro={user.isPro} isAdmin={user.isAdmin} logoutAction={logoutAction} />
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
            <TimeZoneSync />
          </ScanProvider>
        )}
      </body>
    </html>
  );
}
