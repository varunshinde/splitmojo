import Link from "next/link";
import { cookies } from "next/headers";
import { AUTH_FORM_ECHO_COOKIE, parseAuthFormEcho } from "@/lib/auth-form-echo";
import { flashText } from "@/lib/flash";
import { redirectIfAuthed, loginAction, resendVerificationAction } from "../auth-actions";
import { AuthShell } from "@/components/AuthShell";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, Input, Label } from "@/components/ui/ui";
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string; unverified?: string }> }) {
  await redirectIfAuthed();
  const sp = await searchParams;
  // #178: prefill the typed email after an error (httpOnly cookie set by
  // the action; never the URL, never the password).
  const echo = sp.error ? parseAuthFormEcho((await cookies()).get(AUTH_FORM_ECHO_COOKIE)?.value) : { name: "", email: "" };
  return (
    <AuthShell title="Welcome back" subtitle="Log in to your SplitMojo account to see your balances, groups, and what's new since you were last here.">
      {flashText(sp.notice, "notice") && <div className="mb-4 rounded-lg border border-brand/40 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}
      <form action={loginAction} className="space-y-4">
        <div><Label htmlFor="email">Email address</Label><Input id="email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" className="py-2.5" defaultValue={echo.email} /></div>
        <div><Label htmlFor="password">Password</Label><Input id="password" name="password" type="password" required autoComplete="current-password" className="py-2.5" /></div>
        <SubmitButton pendingLabel="Signing in…" className="w-full py-3 text-base">Log in</SubmitButton>
      </form>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 text-sm">
        <Link href="/forgot-password" className="inline-flex min-h-11 items-center md:min-h-0 font-medium text-brand hover:underline">Forgot password?</Link>
        <span className="inline-flex items-center gap-1 text-neutral-500">New here? <Link href="/signup" className="inline-flex min-h-11 items-center md:min-h-0 font-semibold text-brand hover:underline">Sign up free</Link></span>
      </div>

      <div className="mt-8 border-t border-neutral-100 pt-6">
        <h2 className="mb-1 text-sm font-semibold">Didn&rsquo;t get the verification email?</h2>
        <p className="mb-3 text-sm text-neutral-500">Enter your email and we&rsquo;ll send a fresh verification link. (For privacy, this always shows the same confirmation.)</p>
        <form action={resendVerificationAction} className="flex items-end gap-2">
          <div className="flex-1"><Label htmlFor="resend-email">Email address</Label><Input id="resend-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" defaultValue={echo.email} /></div>
          <SubmitButton pendingLabel="Sending…" variant="secondary">Resend</SubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}
