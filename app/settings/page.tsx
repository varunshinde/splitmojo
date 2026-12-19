import { prisma } from "@/lib/db";
import { flashText } from "@/lib/flash";
import { requireUser } from "@/lib/auth";
import { getFriends, getMyGroupSummaries, publicUserSelect } from "@/lib/data";
import { describeDevice, hashDeviceToken, locationLabel, DEVICE_TOKEN_COOKIE } from "@/lib/device";
import { formatMoney } from "@/lib/format";
import { cookies } from "next/headers";
import { removeDefaultSplitForm, setDefaultSplitForm, updatePaymentHandlesForm, updateProfileForm } from "../actions";
import { deleteAccountAction } from "../auth-actions";
import { changePasswordAction, revokeTrustedDeviceAction } from "../auth-actions";
import { Avatar } from "@/components/Avatar";
import { Button, Card, Input, Label, selectClass } from "@/components/ui/ui";
import { CurrencySelect } from "@/components/CurrencySelect";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LocalDate } from "@/components/LocalDate";
export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const [friends, groups, splits, devices] = await Promise.all([
    getFriends(me.id),
    getMyGroupSummaries(me.id),
    prisma.defaultSplit.findMany({ where: { userId: me.id }, include: { group: { select: { id: true, name: true } }, otherUser: { select: publicUserSelect } } }).catch(() => []),
    prisma.trustedDevice.findMany({ where: { userId: me.id }, orderBy: { lastSeenAt: "desc" } }).catch(() => []),
  ]);
  const myToken = (await cookies()).get(DEVICE_TOKEN_COOKIE)?.value;
  const myTokenHash = myToken ? hashDeviceToken(myToken) : null;
  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <h1 className="text-2xl font-bold">Settings</h1>
      {flashText(sp.notice, "notice") && <div className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}

      <Card>
        <div className="mb-3 flex items-center gap-3">
          <Avatar name={me.name} seed={me.email} size="lg" />
          <div>
            <div className="text-lg font-semibold">{me.name}{me.isPro ? <span className="ml-2 rounded bg-brand px-1.5 py-0.5 text-xs font-bold text-onbrand">PRO</span> : null}</div>
            <div className="break-all text-sm text-neutral-500">{me.email}</div>
          </div>
        </div>
        <form action={updateProfileForm} className="grid gap-3 sm:flex sm:flex-wrap sm:items-end">
          <div className="w-full min-w-0 flex-1 sm:min-w-52"><Label htmlFor="name">Name</Label><Input id="name" name="name" defaultValue={me.name} required maxLength={100} /></div>
          <div className="w-full sm:w-64"><Label htmlFor="defaultCurrency">Default currency</Label><CurrencySelect id="defaultCurrency" name="defaultCurrency" defaultValue={me.defaultCurrency} /></div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="liveCurrencyConversion" defaultChecked={me.liveCurrencyConversion} className="h-5 w-5 accent-[#1CC29F]" />
            Live currency conversion at settle time
          </label>
          <Button type="submit">Save profile</Button>
        </form>
        <div className="mt-3 text-sm text-neutral-500">
          Receipt storage used: {(Number(me.receiptStorageUsedBytes) / (1024 * 1024)).toFixed(1)} MB of {(Number(me.receiptStorageQuotaBytes) / (1024 * 1024 * 1024)).toFixed(0)} GB
        </div>
        <a className="mt-2 inline-flex min-h-11 items-center font-semibold text-brand hover:underline md:min-h-0" href="/api/export">Export all my data (JSON)</a>
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold">Payment handles</h2>
        <p className="mb-3 text-sm text-neutral-500">
          Optional. When someone owes you, the settle screen can offer a button that opens their payment
          app with the amount filled in for your handle — SplitMojo never sends the payment, and they
          still record it here for you to confirm. Handles are shown only to a person who owes you, on
          that settle screen. Check the spelling: money goes to whoever owns the handle, and we can&rsquo;t
          verify it&rsquo;s yours. Leave a field blank to remove that handle.
        </p>
        <form action={updatePaymentHandlesForm} className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <Label htmlFor="venmoHandle">Venmo username</Label>
            <Input id="venmoHandle" name="venmoHandle" defaultValue={me.venmoHandle ?? ""} placeholder="@your-name" autoComplete="off" maxLength={60} />
          </div>
          <div className="min-w-0">
            <Label htmlFor="cashAppHandle">Cash App $Cashtag</Label>
            <Input id="cashAppHandle" name="cashAppHandle" defaultValue={me.cashAppHandle ?? ""} placeholder="$yourname" autoComplete="off" maxLength={60} />
          </div>
          <div className="min-w-0">
            <Label htmlFor="paypalHandle">PayPal.me name</Label>
            <Input id="paypalHandle" name="paypalHandle" defaultValue={me.paypalHandle ?? ""} placeholder="paypal.me/yourname" autoComplete="off" maxLength={60} />
          </div>
          <div className="min-w-0">
            <Label htmlFor="zelleHandle">Zelle email or US phone</Label>
            <Input id="zelleHandle" name="zelleHandle" defaultValue={me.zelleHandle ?? ""} placeholder="you@example.com" autoComplete="off" maxLength={254} />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" variant="secondary">Save payment handles</Button>
          </div>
        </form>
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold">Appearance</h2>
        <p className="mb-3 text-sm text-neutral-500">Light, dark, or follow your device. Applies right away on this device.</p>
        <ThemeToggle />
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold">Change password</h2>
        <p className="mb-3 text-sm text-neutral-500">Changing your password signs out all your other sessions.</p>
        <form action={changePasswordAction} className="grid gap-3 sm:flex sm:flex-wrap sm:items-end">
          <div className="min-w-0 flex-1"><Label htmlFor="currentPassword">Current password</Label><Input id="currentPassword" name="currentPassword" type="password" required autoComplete="current-password" /></div>
          <div className="min-w-0 flex-1"><Label htmlFor="newPassword">New password</Label><Input id="newPassword" name="newPassword" type="password" required minLength={10} autoComplete="new-password" /></div>
          <Button type="submit" variant="secondary">Change password</Button>
        </form>
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold">Trusted devices</h2>
        <p className="mb-3 text-sm text-neutral-500">
          Signing in from a device that isn&rsquo;t listed here requires a code we email you. You also get an
          email alert whenever you sign in from a new device or a new location. Remove a device to make it
          ask for a code again.
        </p>
        {devices.length === 0 ? (
          <p className="text-sm text-neutral-500">No trusted devices yet — your next sign-in from each device will ask for a code once.</p>
        ) : (
          <div className="divide-y divide-neutral-100">
            {devices.map((d) => (
              <div key={d.id} className="flex min-h-[52px] items-center gap-3 py-2.5 md:min-h-12">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {describeDevice(d.userAgent)}
                    {d.tokenHash === myTokenHash && <span className="ml-2 rounded bg-brand-light px-1.5 py-0.5 text-xs font-semibold text-brand-dark">This device</span>}
                  </div>
                  {/* #168: location/IP/last-seen are the evidence for
                      "is this device mine?" — wrap, never truncate. */}
                  <div className="break-words text-[13px] text-neutral-500">
                    {locationLabel({ city: d.city, region: d.region, country: d.country })} · IP <span className="break-all">{d.ipAddress}</span> · last seen <LocalDate iso={d.lastSeenAt.toISOString()} />
                  </div>
                </div>
                <form action={revokeTrustedDeviceAction} className="shrink-0">
                  <input type="hidden" name="deviceId" value={d.id} />
                  <Button type="submit" variant="ghost" className="min-h-11 px-2 text-sm text-neutral-600 hover:text-red-700 md:min-h-0 md:py-1.5 md:text-xs">Remove</Button>
                </form>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-semibold">Default split</h2>
        <p className="mb-2 text-sm text-neutral-500">Save your usual percentage for one scope: a group, a friend, or leave both blank for a global default. Saving the same scope again replaces the old one.</p>
        <form action={setDefaultSplitForm} className="grid gap-3 sm:flex sm:flex-wrap sm:items-end">
          <div><Label>Your %</Label><Input name="percentage" type="number" min="0" max="100" required className="w-24" /></div>
          <div className="min-w-0 flex-1"><Label>Group</Label>
            <select name="groupId" className={`${selectClass} w-full`}><option value="">—</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
          <div className="min-w-0 flex-1"><Label>Friend</Label>
            <select name="otherUserId" className={`${selectClass} w-full`}><option value="">—</option>{friends.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
          <Button type="submit">Save</Button>
        </form>
        {splits.length > 0 && (
          <div className="mt-2 divide-y divide-neutral-100">
            {splits.map((s) => (
              <div key={s.id} className="flex min-h-11 items-center gap-3 py-1">
                <span className="min-w-0 flex-1 break-words text-sm">{s.percentage}% — {s.group ? `group ${s.group.name}` : s.otherUser ? `with ${s.otherUser.name}` : "global"}</span>
                <form action={removeDefaultSplitForm} className="shrink-0">
                  <input type="hidden" name="defaultSplitId" value={s.id} />
                  <Button type="submit" variant="ghost" className="min-h-11 px-2 text-sm text-neutral-600 hover:text-red-700 md:min-h-0 md:py-1.5 md:text-xs">Remove</Button>
                </form>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Currency conversion</h2>
        <p className="text-sm text-neutral-500">50 currencies are supported, each with its own symbol and decimal places (yen and won have no smaller unit; Kuwaiti dinar goes to three places). Balances convert with the built-in rate table. With live currency conversion on (above), the settle screen also lets you pick the currency you actually pay in: where the ECB publishes a reference rate it shows the equivalent at the day&rsquo;s rate (via Frankfurter); other currencies use the built-in estimate, labeled approximate. Either way it records both amounts and still clears the balance exactly in its own currency. Example: {formatMoney(10000, "USD")} in an EUR group converts at the seeded rates.</p>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-red-700">Delete account</h2>
        <p className="mb-2 text-sm text-neutral-500">Permanently deletes your login, sessions, and trusted devices, and anonymizes your profile. Expenses you shared stay in other people&rsquo;s ledgers under the name &ldquo;Deleted user&rdquo; — their balances would break otherwise. This cannot be undone.</p>
        <form action={deleteAccountAction} className="grid gap-3 sm:flex sm:flex-wrap sm:items-end">
          <div className="w-full sm:w-auto"><Label>Confirm with your password</Label><Input name="current_password" type="password" required autoComplete="current-password" className="w-full sm:w-64" /></div>
          <Button type="submit" className="bg-red-600 text-onbrand hover:bg-red-700">Delete my account</Button>
        </form>
      </Card>
    </div>
  );
}
