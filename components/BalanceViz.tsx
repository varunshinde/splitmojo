import Link from "next/link";
import { clsx } from "clsx";
import type { ReactNode } from "react";
import { Avatar } from "@/components/Avatar";
import { Card } from "@/components/ui/ui";
import { formatMoney, formatMoneySymbol } from "@/lib/format";

// Shared balance language: one net number first, a short action list
// second, plain ranked rows third. Direction is carried by words and
// color, never by bar length. Teal = owed to the viewer, orange =
// viewer owes, gray = settled. Arrows point debtor -> creditor.
// Sign convention: positive cents = counterparty owes the viewer.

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

export function AvatarFlow({
  fromName,
  fromSeed,
  fromAvatarName,
  fromGlyph,
  toName,
  toSeed,
  toAvatarName,
  toGlyph,
  size = "md",
}: {
  fromName: string;
  fromSeed?: string;
  /** Real name for initials when the label is "You". */
  fromAvatarName?: string;
  /** Glyph instead of initials (email-only invitees, #312). */
  fromGlyph?: string;
  toName: string;
  toSeed?: string;
  toAvatarName?: string;
  toGlyph?: string;
  size?: "sm" | "balance" | "md" | "lg";
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {/* On phones the name text carries direction; dropping the
          from-avatar keeps names from truncating next to the action. */}
      <span className="hidden sm:inline-flex">
        <Avatar name={fromAvatarName ?? fromName} seed={fromSeed} size={size} glyph={fromGlyph} />
      </span>
      <DirectionArrow />
      <Avatar name={toAvatarName ?? toName} seed={toSeed} size={size} glyph={toGlyph} />
    </span>
  );
}

/** Dashboard hero: one sentence, one number, one muted subline. */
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
    <Card className="px-5 py-6">
      <div className="text-[13px] font-medium text-neutral-500">Overall balance</div>
      <div
        className={clsx(
          "mt-1 text-[40px] font-semibold leading-tight tracking-tight tabular-nums",
          totalCents > 0 ? "text-brand" : totalCents < 0 ? "text-owe" : "text-ink",
        )}
      >
        {settled
          ? "You’re all settled up"
          : totalCents > 0
            ? `You’re owed ${formatMoney(totalCents, currency)} overall`
            : totalCents < 0
              ? `You owe ${formatMoney(-totalCents, currency)} overall`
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
 * Clean balance row: avatar, name, direction on the second line, amount
 * right-aligned, muted chevron when it links somewhere. No bar, track,
 * or tint — scanning is by name and amount.
 */
export function BalanceRow({
  name,
  avatarName,
  avatarGlyph,
  seed,
  note,
  direction,
  amountCents,
  currency,
  tone,
  href,
  wrapName = false,
  directionSegments,
  reserveDirection = false,
}: {
  name: string;
  /** Real name for initials when the label is "You". */
  avatarName?: string;
  avatarGlyph?: string;
  seed?: string;
  note?: string;
  direction: string;
  amountCents: number;
  currency: string;
  tone: "owed" | "owe" | "settled";
  href?: string;
  /** Long names wrap instead of truncating (#212, group Everyone). */
  wrapName?: boolean;
  /** Direction as scope segments (#238): each segment's trailing
   *  amount token never breaks; names wrap freely. */
  directionSegments?: string[];
  /** Reserve two direction lines so every row is the same height
   *  regardless of subline wrap (#238, dashboard Balances only).
   *  A third line grows by one leading-5 step, never clips. */
  reserveDirection?: boolean;
}) {
  const inner = (
    <>
      <Avatar name={avatarName ?? name} seed={seed} size="balance" glyph={avatarGlyph} />
      <span className="min-w-0 flex-1">
        <span className={wrapName ? "block break-words text-base font-medium leading-5 text-ink" : "block truncate text-base font-medium leading-5 text-ink"}>
          {name}
          {note ? <span className="ml-1 text-[13px] font-normal text-neutral-400">{note}</span> : null}
        </span>
        <span className={clsx("block break-words text-[13px] leading-5 text-neutral-500", reserveDirection && "min-h-10")}>
          {directionSegments
            ? directionSegments.map((segment, i) => {
                // Keep the trailing amount token unbroken; the scope
                // name itself wraps freely (segment units orphaned
                // amounts on phones).
                const cut = segment.lastIndexOf(" ");
                const label = cut > 0 ? segment.slice(0, cut) : segment;
                const amount = cut > 0 ? segment.slice(cut + 1) : "";
                return (
                  <span key={i}>
                    {i > 0 && " · "}
                    {amount ? (
                      <>
                        {label} <span className="whitespace-nowrap">{amount}</span>
                      </>
                    ) : (
                      segment
                    )}
                  </span>
                );
              })
            : direction}
        </span>
      </span>
      <span
        className={clsx(
          "shrink-0 whitespace-nowrap text-right text-base font-semibold tabular-nums",
          reserveDirection && "leading-5",
          tone === "owed" ? "text-brand" : tone === "owe" ? "text-owe" : "text-neutral-400",
        )}
      >
        {formatMoneySymbol(Math.abs(amountCents), currency)}
      </span>
      {href && (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="hidden h-4 w-4 shrink-0 text-neutral-300 sm:block"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
      )}
    </>
  );
  const classes = clsx("flex min-h-[52px] gap-3 rounded-lg px-2 py-2 md:min-h-12", reserveDirection ? "items-start" : "items-center");
  return href ? (
    <Link href={href} className={clsx(classes, "transition hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:bg-neutral-100")}>
      {inner}
    </Link>
  ) : (
    <div className={classes}>{inner}</div>
  );
}

/**
 * Settle-plan sentence row: "Arjun → Priya" with avatar pair, exact
 * amount, and an optional action where the viewer is a party.
 */
export function SettleRow({
  fromName,
  fromSeed,
  fromAvatarName,
  fromGlyph,
  toName,
  toSeed,
  toAvatarName,
  toGlyph,
  amountCents,
  currency,
  tone,
  action,
  scopeLabel,
}: {
  fromName: string;
  fromSeed?: string;
  fromAvatarName?: string;
  fromGlyph?: string;
  toName: string;
  toSeed?: string;
  toAvatarName?: string;
  toGlyph?: string;
  amountCents: number;
  currency: string;
  tone: "owe" | "owed" | "neutral";
  action?: ReactNode;
  /** Settlement scope (#125), e.g. "In Goa Trip" / "Outside groups". */
  scopeLabel?: string;
}) {
  const amountClass = clsx(
    "whitespace-nowrap text-base font-semibold tabular-nums",
    tone === "owe" ? "text-owe" : tone === "owed" ? "text-brand" : "text-ink",
  );
  return (
    // Container-aware (#87): the row decides by its own width, not the
    // viewport — the dashboard rail is 22rem wide at desktop widths,
    // where viewport breakpoints squeezed the name to one letter.
    // Narrow base (<30rem container: phone, rail): names + stacked
    // amount only, no avatar pair. Wide: avatar pair + inline amount.
    <div className="@container flex min-h-[52px] items-center gap-x-3 px-2 py-2 md:min-h-12">
      <span className="hidden @min-[30rem]:inline-flex">
        <AvatarFlow fromName={fromName} fromSeed={fromSeed} fromAvatarName={fromAvatarName} fromGlyph={fromGlyph} toName={toName} toSeed={toSeed} toAvatarName={toAvatarName} toGlyph={toGlyph} size="balance" />
      </span>
      <div className="min-w-0 flex-1">
        <div data-settle-name className="break-words text-base font-medium leading-5 text-ink @min-[30rem]:truncate">
          {fromName} <span aria-hidden="true">→</span> {toName}
        </div>
        {scopeLabel && <div className="truncate text-[13px] leading-5 text-neutral-500">{scopeLabel}</div>}
        <div className={clsx(amountClass, "text-sm @min-[30rem]:hidden")}>{formatMoneySymbol(amountCents, currency)}</div>
      </div>
      <div className={clsx(amountClass, "hidden shrink-0 @min-[30rem]:block")}>{formatMoneySymbol(amountCents, currency)}</div>
      {action && <span className="ml-auto shrink-0 @min-[30rem]:ml-0">{action}</span>}
    </div>
  );
}
