import Link from "next/link";
import { LogoMark } from "@/components/LogoMark";
import type { ReactNode } from "react";

export const metadata = {
  title: "Privacy Policy — SplitMojo",
  description:
    "What SplitMojo collects, why, and what you can do about it. No ads, no data sales.",
};

/* The public privacy policy. The canonical text lives in PRIVACY.md in the
   repository; this page renders the same policy for the hosted service.
   Keep the two in sync when either changes. */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-neutral-900">{title}</h2>
      <div className="space-y-2 text-[15px] leading-relaxed text-neutral-700">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-app">
      <div className="mx-auto max-w-3xl px-5 py-10">
        <header className="mb-8 flex items-center gap-3">
          <Link href="/" className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <LogoMark className="h-10 w-10 text-app" />
            <span className="text-xl font-bold text-neutral-900">
              Split<span className="text-brand">Mojo</span>
            </span>
          </Link>
        </header>

        <h1 className="text-3xl font-bold text-neutral-900">Privacy Policy</h1>
        <p className="mt-1 text-sm text-neutral-500">Last updated: December 24, 2026</p>

        <div className="mt-8 space-y-8">
          <p className="text-[15px] leading-relaxed text-neutral-700">
            SplitMojo is a free, open-source expense-splitting app. This policy describes what the
            hosted service at splitmojo.com and the official SplitMojo iPhone and Android apps collect, why,
            and what you can do about it. It is written to match what the code actually does — the source is public, so you can verify
            every claim here. If you self-host SplitMojo, you are your own operator and this policy
            does not apply to your instance.
          </p>

          <Section title="Who operates SplitMojo">
            <p>
              SplitMojo is an open-source project maintained by its contributors. Questions about
              privacy: open an issue at{" "}
              <a
                href="https://github.com/varunshinde/splitmojo"
                target="_blank"
                rel="noreferrer"
                className="text-brand underline"
              >
                github.com/varunshinde/splitmojo
              </a>{" "}
              or use the contact options on that page.
            </p>
          </Section>

          <Section title="What we collect">
            <p>
              <strong>Account information.</strong> Your name, email address, and a securely hashed
              password (bcrypt — we never store or see your actual password). If someone invites
              you by email before you have an account, we store that email address as a placeholder
              account so the invitation can find you when you sign up.
            </p>
            <p>
              <strong>Content you create.</strong> The expenses, splits, groups, friendships,
              settlements, notes, and categories you add, and any feedback you send through the
              in-app feedback form or as an app rating — this is the service working as intended.
              If you attach a receipt photo to an expense, the image is stored so the people
              sharing that expense can see it. Receipt scanning (OCR) runs{" "}
              <strong>entirely in your browser</strong>; the image is only uploaded if you choose
              to attach it.
            </p>
            <p>
              <strong>Security records.</strong> To protect accounts, we log sign-in attempts
              (email, time, success or failure) and, for devices you mark as trusted, the
              device&apos;s browser type, IP address, and approximate location (city, region,
              country) derived from that IP address by our hosting provider. We use this to alert
              you when your account is accessed from a new device or location, and to throttle
              abuse. We also email you whenever your password is changed. Sign-ups and sign-ins also stamp the account itself with the same
              approximate location. Trusted-device records expire after 90 days of inactivity.
            </p>
            <p>
              <strong>Error reports.</strong> When something goes wrong, we send a diagnostic
              report to our error-tracking provider, Sentry: the error message and stack trace,
              the page or action that triggered it, and basic technical context such as browser
              and operating system. Reports are used only to find and fix bugs — never for
              advertising or profiling.
            </p>
            <p>
              <strong>Aggregate statistics.</strong> We compute simple totals from the data
              above — such as account counts and sign-ups by country — to run and improve the
              service. Only administrators can see them; we use no third-party analytics
              service.
            </p>
            <p>
              <strong>Cookies.</strong> SplitMojo uses only functional cookies: a session cookie
              that keeps you signed in, a trusted-device cookie that remembers browsers you&apos;ve
              approved, a short-lived cookie used during sign-in verification, and a
              time-zone cookie holding only your browser&apos;s IANA time zone name (for
              example America/Denver) so &quot;today&quot; and &quot;this month&quot; follow your local
              calendar; it stays on your device, is never stored on your account, and
              updates itself when you travel. There are{" "}
              <strong>no advertising cookies, no analytics cookies, and no third-party trackers</strong>{" "}
              anywhere in the app. Error reporting (above) is not tracking — it sends data only
              when something actually goes wrong.
            </p>
            <p>
              <strong>Payment handles (optional).</strong> If you save a Venmo, Cash App, PayPal.me,
              or Zelle handle in Settings, we store that handle so the settle screen can offer
              someone who owes you a button that opens their payment app with the amount filled in.
              Your handle is shown only to a person who currently owes you, on that settle screen —
              never in friend lists, groups, or search. You can remove a handle any time by clearing
              the field, and deleting your account erases them. We cannot verify a handle belongs
              to you.
            </p>
            <p>
              <strong>What we never collect.</strong> We do not process payments and never see your
              bank, card, or payment-app credentials or balances — a &ldquo;settlement&rdquo; in
              SplitMojo is a record that money changed hands, not a transfer, and a payment-handoff
              button only opens the other app; the payment itself happens there. We do not sell
              personal data. We do not run ads.
            </p>
          </Section>

          <Section title="The iPhone and Android apps">
            <p>
              This policy also covers the official SplitMojo apps for iPhone and Android. The apps
              use the same account and the same hosted service as the website, so everything above
              applies to them too. They have no ads, no third-party analytics, and no trackers,
              and they do not access your contacts — friends are added by an email address you
              type. A few things are specific to the apps:
            </p>
            <ul className="list-disc space-y-2 pl-5">
              <li className="space-y-2">
                <p>
                  <strong>Push notifications.</strong> If you turn on notifications, we store your
                  phone&apos;s push token, whether it is an iPhone or an Android phone, and its
                  time zone, so that only security alerts arrive at night. We also store which
                  kinds of notification you want and any groups you have muted. Notifications can
                  be about friend requests, group invitations, payments, shared expenses, your
                  monthly balances, and the security of your account. They can name a person or a
                  group, but never an amount, an expense description, or an email address.
                </p>
                <p>
                  Notifications are delivered through Expo&apos;s push service, which passes them
                  to Apple for iPhones or to Google Firebase Cloud Messaging for Android phones.
                  Each receives the token and the notification content needed to deliver it.
                </p>
                <p>
                  You can turn notifications off at any time in your phone&apos;s settings. We
                  remove the token when you delete your account, when your password is changed,
                  when the app is uninstalled and a delivery fails, or when the app has not been
                  opened for 60 days. Our record of each notification is deleted about 45 days
                  after it is sent.
                </p>
              </li>
              <li>
                <strong>Camera and photos.</strong> The app asks for camera or photo-library
                permission only when you choose to attach a receipt photo to an expense. Only the
                image you take or pick is uploaded, and it is stored and shared exactly like a
                receipt uploaded on the website: visible to the people sharing that expense. The
                app does not scan or upload your photo library in the background.
              </li>
              <li>
                <strong>Device and trusted-device information.</strong> Signing in from the app
                records the same security information as the website: a description of the device
                derived from its user-agent string, such as &ldquo;iPhone&rdquo;, its IP address,
                and the approximate location (city, region, country) derived from that IP address.
                This is used only to recognize trusted devices, alert you about new sign-ins, and
                throttle abuse. The app does not collect precise or GPS location. Trusted-device
                records expire after 90 days of inactivity and can be revoked from Settings.
              </li>
              <li>
                <strong>Kept on your phone.</strong> The apps have no cookies. Your session and
                trusted-device tokens are kept in your phone&apos;s secure storage: the Keychain
                on iPhone, and Android&apos;s secure storage on Android. The app also remembers
                your light or dark mode choice and when it last asked you for a rating. An iPhone
                can keep Keychain items after an app is deleted, so log out first if you are
                giving the phone away.
              </li>
              <li>
                <strong>Crash and error diagnostics.</strong> When the app or our servers hit an
                error, a diagnostic report may be sent to Sentry as described under &ldquo;Error
                reports&rdquo; above — the error and stack trace plus basic technical context such
                as app version, operating-system version, and device type — used only to find and
                fix bugs, never for advertising or profiling.
              </li>
            </ul>
          </Section>

          <Section title="How your information is shared">
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <strong>With the people you share with.</strong> Friends and group members can see
                the expenses, splits, and receipts that involve them — that&apos;s the point of the
                app. Your email address is visible to people you are friends with or share a group
                with.
              </li>
              <li>
                <strong>With service providers that run the app:</strong> Vercel (hosting and
                receipt file storage), Neon (database), Resend (sending sign-in, verification,
                and alert emails), Sentry (error reports), and, if you turn on notifications, Expo
                together with Apple (iPhone) or Google Firebase Cloud Messaging (Android) to
                deliver them. Each receives only what it needs to do its job.
              </li>
              <li>
                <strong>With administrators.</strong> The site operator&apos;s admin panel can view
                account and content data to run, secure, and support the service. Every change an
                administrator makes is recorded in an audit log.
              </li>
              <li>
                <strong>For legal reasons.</strong> We may disclose information if required by law,
                or to protect the security of the service and its users.
              </li>
              <li>
                <strong>Never for marketing.</strong> No sale, no rental, no ad networks.
              </li>
            </ul>
          </Section>

          <Section title="Your controls">
            <ul className="list-disc space-y-2 pl-5">
              <li>
                <strong>Export.</strong> You can download your data from Settings at any time.
              </li>
              <li>
                <strong>Delete your account.</strong> Deleting your account in Settings permanently
                removes your name, email, password, sessions, trusted devices, push tokens,
                notification settings, and receipts. So that shared group history stays accurate for the other members, your past expenses
                remain visible under the name &ldquo;Deleted user&rdquo; with no link back to your
                identity.
              </li>
              <li>
                <strong>Revoke devices.</strong> You can un-trust any signed-in device from
                Settings, which signs it out and requires a fresh verification code next time.
              </li>
            </ul>
          </Section>

          <Section title="Retention">
            <p>
              We keep your information for as long as your account exists. Security logs are kept
              only as long as they are useful for protecting accounts. Deleted-account data is
              anonymized as described above.
            </p>
          </Section>

          <Section title="Security">
            <p>
              Passwords are hashed with bcrypt; sign-in and setup links use single-use, hashed
              tokens; the site is served over HTTPS; and database access for the app is restricted
              to the minimum permissions it needs. No system is perfectly secure, but the codebase
              is open — audits and reports are welcome on GitHub.
            </p>
          </Section>

          <Section title="Children">
            <p>
              SplitMojo is not directed at children under 13, and we do not knowingly collect their
              information.
            </p>
          </Section>

          <Section title="Changes to this policy">
            <p>
              If this policy changes materially, we will update the date above and note the change
              in the project changelog on GitHub. The current version always lives on this page and
              in the project repository.
            </p>
          </Section>
        </div>

        <footer className="mt-12 flex flex-col items-center justify-between gap-2 border-t border-neutral-200 pt-5 text-sm text-neutral-500 sm:flex-row">
          <span>SplitMojo — split expenses, stay friends.</span>
          <span className="flex gap-4">
            <Link href="/" className="hover:text-brand">
              Home
            </Link>
            <a
              href="https://github.com/varunshinde/splitmojo"
              target="_blank"
              rel="noreferrer"
              className="hover:text-brand"
            >
              GitHub
            </a>
          </span>
        </footer>
      </div>
    </div>
  );
}
