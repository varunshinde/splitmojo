import Link from "next/link";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/ui";

/* The page you land on after logging out: a confirmation with the same
   brand character as the login page, instead of being silently dropped
   back on the login form. */
export default function LoggedOutPage() {
  return (
    <AuthShell
      title="You're logged out"
      subtitle="Your session on this device has ended. Your groups, balances, and receipts are saved and will be right here when you come back."
    >
      <div className="space-y-3">
        <div className="flex items-start gap-2.5 rounded-2xl bg-brand-light px-4 py-3 text-sm text-brand-dark">
          <svg viewBox="0 0 20 20" fill="currentColor" className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true">
            <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7 7a1 1 0 0 1-1.4 0l-3-3a1 1 0 1 1 1.4-1.4L9 11.6l6.3-6.3a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
          </svg>
          <span><strong>Signed out safely.</strong> Nobody can reach your account from this browser until you log in again.</span>
        </div>
        <Link href="/login" className="block">
          <Button className="w-full py-3 text-base">Log back in</Button>
        </Link>
        <Link href="/" className="block">
          <Button variant="secondary" className="w-full py-3 text-base">Back to the home page</Button>
        </Link>
        <p className="pt-1 text-center text-xs text-neutral-400">
          Signed out on a shared computer? You&apos;re all set — closing the tab is enough.
        </p>
      </div>
    </AuthShell>
  );
}
