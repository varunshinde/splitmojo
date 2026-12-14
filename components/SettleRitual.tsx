"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { clsx } from "clsx";
import { Avatar } from "./Avatar";
import { Button, Input, Label } from "./ui/ui";
import { recordSettlementForm } from "@/app/actions";
import { formatMoney } from "@/lib/format";
import { checkSettleAmount, settleButtonLabel, settleSentence } from "@/lib/settle";

/* The settle-up ritual: two large avatars, a dotted arrow from debtor
   to creditor, one plain sentence, an editable amount defaulting to
   the exact balance, and one dominant primary button with a literal
   label ("Pay Arjun USD 142.00") that updates live. Direction color
   lives in the amount and arrow only; the primary button is the same
   teal as every other primary action. There is no payment-method
   field in the data model, so instead of fake method pills the copy
   says plainly that this records a payment made outside the app.
   Recording still starts PENDING — the other party confirms before
   balances move (unchanged semantics). */

function SubmitButton({ label, disabled }: { label: string; disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      disabled={disabled || pending}
      className={clsx("min-h-12 w-full text-base md:min-h-12", pending && "animate-pulse")}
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
  youPay,
  balanceCents,
  currency,
  groupId,
  groupName,
  back,
  defaultAmountCents,
}: {
  meId: string;
  meName: string;
  meEmail: string;
  otherId: string;
  otherName: string;
  otherEmail: string;
  /** True when the viewer owes and is paying. */
  youPay: boolean;
  /** Outstanding balance, absolute cents. */
  balanceCents: number;
  currency: string;
  groupId?: string | null;
  groupName?: string | null;
  back: string;
  defaultAmountCents?: number;
}) {
  const [amount, setAmount] = useState(((defaultAmountCents ?? balanceCents) / 100).toFixed(2));
  const check = checkSettleAmount(amount, balanceCents);
  const debtor = youPay ? { name: "You", seed: meEmail } : { name: otherName, seed: otherEmail };
  const creditor = youPay ? { name: otherName, seed: otherEmail } : { name: "You", seed: meEmail };
  const directionClass = youPay ? "text-owe" : "text-brand";

  return (
    <form action={recordSettlementForm} className="space-y-5" noValidate>
      <input type="hidden" name="fromUserId" value={youPay ? meId : otherId} />
      <input type="hidden" name="toUserId" value={youPay ? otherId : meId} />
      {groupId && <input type="hidden" name="groupId" value={groupId} />}
      <input type="hidden" name="currency" value={currency} />
      <input type="hidden" name="back" value={back} />

      <div className="flex items-start justify-center gap-2 pt-1" aria-hidden="true">
        <span className="flex w-24 flex-col items-center gap-1.5 text-center">
          <Avatar name={debtor.name === "You" ? meName : debtor.name} seed={debtor.seed} size="xl" />
          <span className="w-full truncate text-sm font-semibold text-ink">{debtor.name}</span>
          <span className="text-xs text-neutral-500">pays</span>
        </span>
        <svg
          viewBox="0 0 96 24"
          className={clsx("mt-6 h-6 w-24 shrink-0", directionClass)}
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

      <p className="text-center text-base leading-6 text-ink" aria-live="polite">
        {settleSentence({ otherName, youPay, currency, check, groupName })}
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
              ? `Exact balance: ${formatMoney(balanceCents, currency)}. You can pay part of it — edit the amount.`
              : check.kind === "partial"
                ? `Partial payment of the ${formatMoney(balanceCents, currency)} balance.`
                : `More than the ${formatMoney(balanceCents, currency)} balance.`}
          </p>
        )}
      </div>

      <SubmitButton
        label={settleButtonLabel(otherName, youPay, currency, check)}
        disabled={!check.ok}
      />
      <p className="text-center text-[13px] leading-5 text-neutral-500">
        This records a payment made outside SplitMojo — cash, bank transfer, or any app.{" "}
        {otherName} confirms it before balances move.
      </p>
    </form>
  );
}

