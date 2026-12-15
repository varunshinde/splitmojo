"use client";

import { useEffect, useId, useState } from "react";
import { clsx } from "clsx";
import { coinFraction, coinGeometry } from "@/lib/split-coin";
import { formatMoney } from "@/lib/format";

// Dashboard hero: the Split Coin (the logo) made proportional. Teal
// share = total owed to you, orange share = total you owe, split by the
// logo's S-curve with its white gap. On load the split sweeps from
// 50/50 to the true proportion once (280ms, ease-out); no idle motion,
// and prefers-reduced-motion jumps straight to the true proportion.
// The coin is a picture of numbers that also appear as text (sentence,
// legend, rows below), so its aria-label repeats them in words.

const TEAL = "#1CC29F";
const ORANGE = "#FF652F";
const SETTLED_GRAY = "#D4D4D4";
const SWEEP_MS = 280;

export function SplitCoin({
  owedCents,
  oweCents,
  currency,
}: {
  owedCents: number;
  oweCents: number;
  currency: string;
}) {
  const clipId = useId();
  const netCents = owedCents - oweCents;
  const settled = owedCents === 0 && oweCents === 0;
  const target = coinFraction(owedCents, oweCents);

  // Start at 50/50 so the sweep has somewhere to come from; one-sided
  // and settled coins render at their final state immediately.
  const [fraction, setFraction] = useState<number | null>(() =>
    target === null || target === 0 || target === 1 ? target : 0.5,
  );

  useEffect(() => {
    if (target === null || target === 0 || target === 1) {
      setFraction(target);
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setFraction(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / SWEEP_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      setFraction(0.5 + (target - 0.5) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  const geometry = fraction === null ? null : coinGeometry(fraction);
  const sentence = settled
    ? "You're all settled up"
    : netCents > 0
      ? `You're owed ${formatMoney(netCents, currency)} overall`
      : netCents < 0
        ? `You owe ${formatMoney(-netCents, currency)} overall`
        : "You're even overall";
  const ariaLabel = settled
    ? "All settled: no outstanding balances with anyone."
    : `${sentence}: ${formatMoney(owedCents, currency)} owed to you, ${formatMoney(oweCents, currency)} you owe.`;

  return (
    <div className="flex flex-col items-center text-center">
      <h2
        className={clsx(
          "text-[28px] font-semibold leading-tight tracking-tight tabular-nums",
          netCents > 0 ? "text-brand" : netCents < 0 ? "text-owe" : "text-ink",
        )}
      >
        {sentence}
      </h2>

      <div role="img" aria-label={ariaLabel} className="relative mt-4 h-[220px] w-[220px] shrink-0 md:h-[240px] md:w-[240px]">
        <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
          <defs>
            <clipPath id={clipId}>
              <circle cx="32" cy="32" r="28" />
            </clipPath>
          </defs>
          <circle cx="32" cy="32" r="28" fill={settled ? SETTLED_GRAY : TEAL} />
          {geometry?.orangePath && (
            <g clipPath={`url(#${clipId})`}>
              <path d={geometry.orangePath} fill={ORANGE} />
              {geometry.dividerPath && (
                <path d={geometry.dividerPath} fill="none" stroke="#FFFFFF" strokeWidth="3.2" />
              )}
            </g>
          )}
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="rounded-full border border-neutral-200 bg-white px-4 py-1.5 shadow-md">
            {settled ? (
              <span className="text-[15px] font-bold text-ink">All settled</span>
            ) : (
              <>
                <span className="block text-[10px] font-bold uppercase tracking-widest text-neutral-400">Net</span>
                <span
                  className={clsx(
                    "block text-lg font-bold leading-tight tabular-nums",
                    netCents > 0 ? "text-brand" : netCents < 0 ? "text-owe" : "text-ink",
                  )}
                >
                  {netCents > 0 ? "+" : ""}
                  {formatMoney(netCents, currency)}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {settled ? (
        <p className="mt-4 text-sm text-neutral-500">No outstanding balances with anyone.</p>
      ) : (
        <>
          <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-brand" />
              <span className="font-semibold tabular-nums text-brand">{formatMoney(owedCents, currency)}</span>
              <span className="text-neutral-500">owed to you</span>
            </span>
            <span aria-hidden="true" className="text-neutral-300">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-owe" />
              <span className="font-semibold tabular-nums text-owe">{formatMoney(oweCents, currency)}</span>
              <span className="text-neutral-500">you owe</span>
            </span>
          </p>
          <p className="mt-1.5 text-[13px] text-neutral-400">Teal is owed to you, orange is what you owe.</p>
        </>
      )}
    </div>
  );
}
