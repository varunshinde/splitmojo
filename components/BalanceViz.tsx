import Link from "next/link";
import { clsx } from "clsx";
import type { ReactNode } from "react";
import { Avatar } from "@/components/Avatar";
import { Card } from "@/components/ui/ui";
import { formatMoney } from "@/lib/format";
import { barWidthPercent } from "@/lib/balance-viz";

// Shared balance visual language (dashboard, group, friend pages).
// One model everywhere: net position first, actionable payments second,
// history third. Teal (brand) = owed to the viewer, orange (owe) =
// viewer owes, gray = settled — and never color alone: every amount is
// paired with direction words, a sign, or an arrow. Arrows always point
// debtor -> creditor. Pure presentational; data is passed in.
// Sign convention: positive cents = counterparty owes the viewer.

/** Small right-arrow marking money direction (debtor -> creditor). */
export function DirectionArrow({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={clsx("h-4 w-4 shrink-0 text-neutral-400", className)}
    >
      <path d="M4 12h15" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

/** Two avatars with a direction arrow between them: payer -> payee. */
export function AvatarFlow({
  fromName,
  fromSeed,
  toName,
  toSeed,
  size = "md",
}: {
  fromName: string;
  fromSeed?: string;
  toName: string;
  toSeed?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      <Avatar name={fromName} seed={fromSeed} size={size} />
      <DirectionArrow />
      <Avatar name={toName} seed={toSeed} size={size} />
    </span>
  );
}

/**
 * Dashboard balance hero: one large net number with plain-language
 * framing, subtotals beneath. Replaces the old three-column totals card.
 */
export function BalanceHero({
  totalCents,
  youOweCents,
  youAreOwedCents,
  currency,
}: {
  totalCents: number;
  youOweCents: number;
  youAreOwedCents: number;
  currency: string;
}) {
  const settled = youOweCents === 0 && youAreOwedCents === 0;
  return (
    <Card className="px-5 py-5">
      <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">Overall balance</div>
      <div
        className={clsx(
          "mt-1 text-4xl font-semibold tracking-tight tabular-nums",
          totalCents > 0 ? "text-brand" : totalCents < 0 ? "text-owe" : "text-ink",
        )}
      >
        {settled
          ? "You’re all settled up"
          : totalCents > 0
            ? `You’re owed ${formatMoney(totalCents, currency)}`
            : totalCents < 0
              ? `You owe ${formatMoney(-totalCents, currency)}`
              : "You’re even overall"}
      </div>
      <p className="mt-2 text-sm text-neutral-500">
        {settled ? (
          "No outstanding balances with anyone."
        ) : (
          <>
            Owed to you{" "}
            <span className="font-semibold tabular-nums text-brand">{formatMoney(youAreOwedCents, currency)}</span>
            {"  ·  "}
            You owe{" "}
            <span className="font-semibold tabular-nums text-owe">{formatMoney(youOweCents, currency)}</span>
          </>
        )}
      </p>
    </Card>
  );
}

/**
 * Diverging bar: extends right (teal) when the counterparty owes the
 * viewer, left (orange) when the viewer owes. Decorative — the words
 * beside it carry the meaning for screen readers.
 */
export function DivergingBar({
  valueCents,
  maxAbsCents,
  className,
}: {
  valueCents: number;
  maxAbsCents: number;
  className?: string;
}) {
  const halfPct = barWidthPercent(valueCents, maxAbsCents) / 2;
  return (
    <div aria-hidden="true" className={clsx("relative h-2 rounded-full bg-neutral-100", className)}>
      <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-neutral-300" />
      {valueCents !== 0 && (
        <div
          className={clsx("absolute top-0 h-full rounded-full", valueCents > 0 ? "bg-brand" : "bg-owe")}
          style={
            valueCents > 0
              ? { left: "50%", width: `${halfPct}%` }
              : { right: "50%", width: `${halfPct}%` }
          }
        />
      )}
    </div>
  );
}

/**
 * One person's balance as a diverging row: avatar, name, bar, and the
 * exact amount with direction words (caption, e.g. "owes you USD 5.00").
 * Mobile: name/amount on one line, thin bar track beneath — names are
 * never squeezed by the chart. Desktop: bar sits between name and amount.
 */
export function DivergingBalanceRow({
  name,
  seed,
  note,
  valueCents,
  maxAbsCents,
  caption,
  href,
}: {
  name: string;
  seed?: string;
  note?: string;
  valueCents: number;
  maxAbsCents: number;
  caption: string;
  href?: string;
}) {
  const inner = (
    <>
      <Avatar name={name} seed={seed} size="sm" />
      <span className="min-w-0 truncate font-medium">
        {name}
        {note ? <span className="ml-1 text-xs font-normal text-neutral-400">{note}</span> : null}
      </span>
      <span
        className={clsx(
          "shrink-0 text-right font-semibold tabular-nums",
          valueCents > 0 ? "text-brand" : valueCents < 0 ? "text-owe" : "text-neutral-400",
        )}
      >
        {caption}
      </span>
      <DivergingBar
        valueCents={valueCents}
        maxAbsCents={maxAbsCents}
        className="col-span-2 col-start-2 row-start-2 md:col-span-1 md:col-start-3 md:row-start-1"
      />
    </>
  );
  const grid =
    "grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-2 md:grid-cols-[2rem_minmax(8rem,14rem)_minmax(6rem,1fr)_auto] [&>*:nth-child(1)]:row-span-2 md:[&>*:nth-child(1)]:row-span-1 [&>*:nth-child(3)]:col-start-3 md:[&>*:nth-child(3)]:col-start-4";
  return href ? (
    <Link href={href} className={clsx(grid, "hover:bg-neutral-50 active:bg-neutral-100")}>
      {inner}
    </Link>
  ) : (
    <div className={grid}>{inner}</div>
  );
}

/**
 * Directional settle card: "You -> Maya" with avatars, exact amount,
 * and an action slot (button/link/form) supplied by the page.
 * tone colors the amount from the viewer's perspective.
 */
export function SettleCard({
  fromName,
  fromSeed,
  toName,
  toSeed,
  amountCents,
  currency,
  tone,
  action,
}: {
  fromName: string;
  fromSeed?: string;
  toName: string;
  toSeed?: string;
  amountCents: number;
  currency: string;
  tone: "owe" | "owed" | "neutral";
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-sm">
      <AvatarFlow fromName={fromName} fromSeed={fromSeed} toName={toName} toSeed={toSeed} />
      <div className="min-w-0 flex-1 basis-36">
        <div className="truncate font-medium">
          {fromName} <span aria-hidden="true">→</span> {toName}
        </div>
        <div
          className={clsx(
            "text-lg font-semibold tabular-nums",
            tone === "owe" ? "text-owe" : tone === "owed" ? "text-brand" : "text-ink",
          )}
        >
          {formatMoney(amountCents, currency)}
        </div>
      </div>
      {action}
    </div>
  );
}
