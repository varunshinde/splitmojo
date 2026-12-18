"use client";

import { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { clsx } from "clsx";
import { Avatar } from "./Avatar";
import { Button, Input, Label } from "./ui/ui";
import { recordSettlementForm } from "@/app/actions";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { checkSettleAmount, settleButtonLabel, settleSentence } from "@/lib/settle";
import { allocateScopes, type ScopeKey, type ScopeRow } from "@/lib/scopes";
import { convertCurrency, SUPPORTED_CURRENCIES } from "@/lib/currency";
import { effectiveRateScaled, formatRateLine, type RateQuote } from "@/lib/live-rates";
import { shortNameFor } from "@/lib/avatar";

/* The settle-up ritual: two large avatars, a dotted arrow from debtor
   to creditor, one plain sentence, an editable amount defaulting to
   the exact balance, and one dominant primary button with a literal
   label that updates live. With settlement scopes (#125) a selector
   appears before the amount when more than one scope is nonzero:
   each scope on its own, or Everything with an explicit allocation
   preview. Switching scope resets the amount and re-derives the
   direction. Recording starts PENDING — the other party confirms
   each recorded payment before balances move. */

function SubmitButton({ label, ariaLabel, disabled }: { label: string; ariaLabel?: string; disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      aria-label={ariaLabel}
      disabled={disabled || pending}
      className={clsx("min-h-12 w-full break-words text-center text-base leading-snug md:min-h-12", pending && "animate-pulse")}
    >
      {pending ? "Recording…" : label}
    </Button>
  );
}

export function SettleRitual({
  meId,
  meName,
  meEmail,
  otherId,
  otherName,
  otherEmail,
  currency,
  back,
  scopes,
  defaultScopeKey,
  liveConversion,
}: {
  meId: string;
  meName: string;
  meEmail: string;
  otherId: string;
  otherName: string;
  otherEmail: string;
  currency: string;
  back: string;
  /** Scope breakdown vs this person, in `currency` (#125). */
  scopes: ScopeRow[];
  /** Origin scope: the group you came from, or "outside". */
  defaultScopeKey: ScopeKey;
  /** #126 server rate quote when the user enabled live conversion. */
  liveConversion?: RateQuote | null;
}) {
  const nonzero = scopes.filter((row) => row.netCents !== 0);
  const totalCents = scopes.reduce((sum, row) => sum + row.netCents, 0);
  const showSelector = nonzero.length > 1;
  const initialScope: ScopeKey | "everything" =
    nonzero.some((row) => row.key === defaultScopeKey)
      ? defaultScopeKey
      : nonzero[0]?.key ?? "outside";
  const [selected, setSelected] = useState<ScopeKey | "everything">(initialScope);
  const [amount, setAmount] = useState(() => {
    const row = scopes.find((r) => r.key === initialScope);
    return ((row ? Math.abs(row.netCents) : Math.abs(totalCents)) / 100).toFixed(2);
  });

  const [payCurrency, setPayCurrency] = useState(currency);
  const selectedRow = selected === "everything" ? null : scopes.find((row) => row.key === selected) ?? null;
  const targetCents = selected === "everything" ? totalCents : selectedRow?.netCents ?? 0;
  const youPay = targetCents < 0;
  const balanceCents = Math.abs(targetCents);
  const check = checkSettleAmount(amount, balanceCents);

  const allocation = useMemo(() => {
    if (selected !== "everything" || !check.ok) return null;
    return allocateScopes(scopes, {
      amountCents: check.cents,
      youPay,
      originKey: defaultScopeKey,
    });
  }, [selected, check, scopes, youPay, defaultScopeKey]);

  function chooseScope(next: ScopeKey | "everything") {
    setSelected(next);
    const nextTarget = next === "everything" ? totalCents : scopes.find((row) => row.key === next)?.netCents ?? 0;
    setAmount((Math.abs(nextTarget) / 100).toFixed(2));
  }

  const shortOther = shortNameFor(otherName);
  const debtor = youPay ? { name: "You", seed: meEmail } : { name: shortOther, seed: otherEmail };
  const creditor = youPay ? { name: shortOther, seed: otherEmail } : { name: "You", seed: meEmail };
  const directionClass = youPay ? "text-owe" : "text-brand";
  const scopePhrase = selectedRow
    ? selectedRow.key === "outside"
      ? "outside groups"
      : selectedRow.label.replace(/^In /, "in ")
    : null;

  const residualText = allocation
    ? allocation.residuals
        .filter((r) => r.remainingCents !== 0)
        .map((r) =>
          r.remainingCents > 0
            ? `${formatMoney(r.remainingCents, currency)} still owed to you ${r.key === "outside" ? "outside groups" : r.label.replace(/^In /, "in ")}`
            : `${formatMoney(-r.remainingCents, currency)} still owed by you ${r.key === "outside" ? "outside groups" : r.label.replace(/^In /, "in ")}`,
        )
        .join("; ")
    : "";

  const paidCents = liveConversion && check.ok && payCurrency !== currency
    ? convertCurrency(check.cents, currency, payCurrency, liveConversion.rates)
    : null;
  const buttonBase = settleButtonLabel(shortOther, youPay, currency, check);
  const buttonLabel = !check.ok
    ? buttonBase
    : selected === "everything"
      ? `${buttonBase} — everything`
      : `${buttonBase} — ${scopePhrase}`;

  return (
    <form action={recordSettlementForm} className="min-w-0 space-y-5" noValidate>
      <input type="hidden" name="fromUserId" value={youPay ? meId : otherId} />
      <input type="hidden" name="toUserId" value={youPay ? otherId : meId} />
      <input type="hidden" name="scope" value={selected} />
      <input type="hidden" name="originScope" value={defaultScopeKey} />
      <input type="hidden" name="currency" value={currency} />
      {liveConversion && <input type="hidden" name="paidCurrency" value={payCurrency} />}
      <input type="hidden" name="back" value={back} />

      <div className="flex items-start justify-center gap-2 pt-1" aria-hidden="true">
        <span className="flex w-24 flex-col items-center gap-1.5 text-center">
          <Avatar name={debtor.name === "You" ? meName : debtor.name} seed={debtor.seed} size="xl" />
          <span className="w-full truncate text-sm font-semibold text-ink">{debtor.name}</span>
          <span className="text-xs text-neutral-500">pays</span>
        </span>
        <svg
          viewBox="0 0 96 24"
          className={clsx("mt-6 h-6 w-24 min-w-8 max-w-24 flex-1", directionClass)}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <style>{`@keyframes settle-flow{to{stroke-dashoffset:-14}}`}</style>
          <path
            d="M4 12h80"
            strokeDasharray="1 6"
            className="motion-safe:animate-[settle-flow_900ms_linear_infinite]"
          />
          <path d="m76 4 9 8-9 8" strokeDasharray="none" />
        </svg>
        <span className="flex w-24 flex-col items-center gap-1.5 text-center">
          <Avatar name={creditor.name === "You" ? meName : creditor.name} seed={creditor.seed} size="xl" />
          <span className="w-full truncate text-sm font-semibold text-ink">{creditor.name}</span>
          <span className="text-xs text-neutral-500">receives</span>
        </span>
      </div>

      {showSelector && (
        // min-w-0 (#170): a fieldset defaults to min-inline-size:
        // min-content, so long scope labels plus the nowrap amount
        // forced the card wider than a phone viewport.
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-ink">What does this payment settle?</legend>
          <div className="space-y-2" role="radiogroup" aria-label="Settlement scope">
            {nonzero.map((row) => (
              <label
                key={row.key}
                className={clsx(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition",
                  selected === row.key ? "border-brand bg-brand-light/50" : "border-neutral-200 bg-white hover:border-neutral-300",
                )}
              >
                <input
                  type="radio"
                  name="scope-choice"
                  value={row.key}
                  checked={selected === row.key}
                  onChange={() => chooseScope(row.key)}
                  className="h-5 w-5 shrink-0 accent-[#1CC29F]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-semibold text-ink">
                    {row.key === "outside" ? "Outside groups only" : `${row.label} only`}
                  </span>
                  <span className="block text-xs text-neutral-500">
                    {row.netCents < 0 ? `You pay ${shortOther}` : `${shortOther} pays you`}
                  </span>
                </span>
                <span className={clsx("shrink-0 whitespace-nowrap text-sm font-bold tabular-nums", row.netCents < 0 ? "text-owe" : "text-brand")}>
                  {formatMoneySymbol(Math.abs(row.netCents), currency)}
                </span>
              </label>
            ))}
            <label
              className={clsx(
                "flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 transition",
                totalCents === 0
                  ? "cursor-not-allowed border-neutral-200 bg-neutral-50 opacity-70"
                  : selected === "everything"
                    ? "cursor-pointer border-brand bg-brand-light/50"
                    : "cursor-pointer border-neutral-200 bg-white hover:border-neutral-300",
              )}
            >
              <input
                type="radio"
                name="scope-choice"
                value="everything"
                checked={selected === "everything"}
                disabled={totalCents === 0}
                onChange={() => chooseScope("everything")}
                className="h-5 w-5 shrink-0 accent-[#1CC29F]"
              />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-semibold text-ink">Everything with {otherName}</span>
                <span className="block text-xs text-neutral-500">
                  {totalCents === 0
                    ? "Scopes offset each other — settle each scope on its own."
                    : totalCents < 0
                      ? `You pay ${shortOther}, split across scopes`
                      : `${shortOther} pays you, split across scopes`}
                </span>
              </span>
              {totalCents !== 0 && (
                <span className={clsx("shrink-0 whitespace-nowrap text-sm font-bold tabular-nums", totalCents < 0 ? "text-owe" : "text-brand")}>
                  {formatMoneySymbol(Math.abs(totalCents), currency)}
                </span>
              )}
            </label>
          </div>
        </fieldset>
      )}

      <p className="break-words text-center text-base leading-6 text-ink" aria-live="polite">
        {selected === "everything" && check.ok && allocation ? (
          <>
            {youPay ? `Paying ${shortOther} ` : `${shortOther} paying you `}
            <span className="whitespace-nowrap font-semibold tabular-nums">{formatMoney(check.cents, currency)}</span>
            {" records "}
            {allocation.legs.length === 1 ? "one payment" : `${allocation.legs.length} payments`}
            {": "}
            {allocation.legs
              .map((leg) => `${formatMoney(leg.amountCents, currency)} ${leg.key === "outside" ? "outside groups" : leg.label.replace(/^In /, "in ")}`)
              .join(" and ")}
            {`. ${shortOther} confirms each before balances move.`}
            {residualText ? ` After that: ${residualText}.` : ""}
          </>
        ) : (
          settleSentence({ otherName: shortOther, youPay, currency, check, scopeLabel: scopePhrase })
        )}
      </p>

      <div className="mx-auto max-w-xs">
        <Label htmlFor="settle-amount">Amount ({currency})</Label>
        <Input
          id="settle-amount"
          name="amount"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!check.ok}
          aria-describedby={!check.ok ? "settle-amount-error" : "settle-amount-hint"}
          className={clsx("h-14 text-center text-2xl font-semibold tabular-nums md:h-14", directionClass)}
        />
        {!check.ok ? (
          <p id="settle-amount-error" role="alert" className="mt-1.5 text-center text-sm text-red-600">
            {check.error}
          </p>
        ) : (
          <p id="settle-amount-hint" className="mt-1.5 text-center text-[13px] text-neutral-500">
            {check.kind === "exact"
              ? `Exact ${selected === "everything" ? "total" : "scope"} balance: ${formatMoney(balanceCents, currency)}. You can pay part of it — edit the amount.`
              : check.kind === "partial"
                ? `Partial payment of the ${formatMoney(balanceCents, currency)} ${selected === "everything" ? "total" : "scope balance"}.`
                : `More than the ${formatMoney(balanceCents, currency)} ${selected === "everything" ? "total" : "scope balance"}.`}
          </p>
        )}
      </div>

      {liveConversion && (
        <div className="mx-auto max-w-xs">
          <Label htmlFor="pay-currency">Pay in</Label>
          <select
            id="pay-currency"
            value={payCurrency}
            onChange={(e) => setPayCurrency(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-neutral-200 bg-white px-3 text-base text-ink"
          >
            {SUPPORTED_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
            ))}
          </select>
          {paidCents !== null ? (
            <p className="mt-1.5 text-center text-sm text-ink" aria-live="polite">
              {youPay ? "You pay" : `${shortOther} pays`}{" "}
              <span className="whitespace-nowrap font-semibold tabular-nums">{formatMoney(paidCents, payCurrency)}</span>
              {" to clear "}
              <span className="whitespace-nowrap tabular-nums">{formatMoney(check.ok ? check.cents : 0, currency)}</span>
              <span className="block text-[13px] text-neutral-500">
                {formatRateLine(currency, payCurrency, effectiveRateScaled(currency, payCurrency, liveConversion.rates))}
                {" · "}{liveConversion.source}
                {liveConversion.date ? `, ${liveConversion.date}` : ""}
                {liveConversion.live ? " · approximate" : " · live rate unavailable, approximate"}
              </span>
            </p>
          ) : (
            <p className="mt-1.5 text-center text-[13px] text-neutral-500">
              Pick another currency to see what to pay in it.
            </p>
          )}
        </div>
      )}

      <SubmitButton label={buttonLabel} ariaLabel={buttonLabel.replace(shortOther, otherName)} disabled={!check.ok || balanceCents === 0} />
      <p className="text-center text-[13px] leading-5 text-neutral-500">
        This records a payment made outside SplitMojo — cash, bank transfer, or any app.{" "}
        {shortOther} confirms it before balances move.
        {selectedRow && nonzero.length > 1 ? " Other scopes stay exactly as they are." : ""}
      </p>
    </form>
  );
}
