"use client";

import { SegmentedCoin, type SegmentedSlice } from "./Coins";
import { coinSlices, segmentColor } from "@/lib/split-coin";
import { formatMoney } from "@/lib/format";

// Live split preview as a segmented coin: one slice per participant,
// sized by their share, center pill carries the total. Read-only —
// the picker and split controls below remain the inputs. Colors come
// from the brand palette only (you are always ink); legend chips use
// the same color + opacity so slice and row always match.

export interface SplitCoinShare {
  id: string;
  name: string;
  cents: number;
  isMe: boolean;
}

export function SplitCoinPreview({
  shares,
  amountCents,
  currency,
}: {
  shares: SplitCoinShare[];
  amountCents: number | null;
  currency: string;
}) {
  const ordered = [...shares].sort((a, b) => Number(b.isMe) - Number(a.isMe));
  let otherIndex = 0;
  const colorOf = new Map<string, { fill: string; opacity: number }>();
  for (const share of ordered) {
    colorOf.set(share.id, segmentColor(share.isMe ? 0 : otherIndex++, share.isMe));
  }
  const slices: SegmentedSlice[] = coinSlices(
    ordered.map((share) => ({ id: share.id, cents: share.cents })),
  ).map((slice) => ({ ...slice, ...colorOf.get(slice.id)! }));
  const sharesTotal = ordered.reduce((sum, share) => sum + Math.max(0, share.cents), 0);
  const ariaLabel =
    slices.length === 0
      ? "Split preview coin: enter an amount to see how it splits."
      : `Split preview: ${ordered
          .filter((share) => share.cents > 0)
          .map((share) => `${share.name} ${formatMoney(share.cents, currency)}`)
          .join(", ")}.`;

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white px-4 py-4">
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-6">
        <SegmentedCoin slices={slices} size={168} ariaLabel={ariaLabel}>
          <div className="rounded-full border border-neutral-200 bg-white px-4 py-1.5 text-center shadow-md">
            <div className="text-lg font-bold leading-tight tabular-nums text-ink">
              {amountCents !== null && amountCents > 0 ? formatMoney(amountCents, currency) : "—"}
            </div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Total</div>
          </div>
        </SegmentedCoin>
        <div className="w-full min-w-0 flex-1">
          <div className="mb-2 text-center text-xs font-bold uppercase tracking-widest text-neutral-400 sm:text-left">
            How it splits
          </div>
          {ordered.length === 0 ? (
            <p className="text-center text-sm text-neutral-500 sm:text-left">
              Choose who is splitting this expense above.
            </p>
          ) : (
            <div className="divide-y divide-neutral-100">
              {ordered.map((share) => {
                const color = colorOf.get(share.id)!;
                return (
                  <div key={share.id} className="flex min-h-11 items-center gap-3 py-1.5">
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded"
                      style={{ backgroundColor: color.fill, opacity: color.opacity }}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-ink">{share.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-ink">
                      {share.cents > 0 ? formatMoney(share.cents, currency) : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {amountCents !== null && amountCents > 0 && sharesTotal > 0 && sharesTotal !== amountCents && (
            <p className="mt-2 text-[13px] font-medium text-owe">
              Shares add up to {formatMoney(sharesTotal, currency)} — not the total yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
