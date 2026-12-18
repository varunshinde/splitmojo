import { useId, type ReactNode } from "react";
import { clsx } from "clsx";
import { coinGeometry, miniCoinFraction, slicePath, type CoinSlice } from "@/lib/split-coin";
import { coinPillFontSize } from "@/lib/coin-pill";

// Split Coin theme primitives, shared by every page: the S-curve disc
// (dashboard hero, friend pair coin, mini coins) and the segmented
// disc (add-expense split, insights categories). Server-renderable —
// no client state; the add-expense form re-renders them live as the
// split changes. Every coin is a picture of numbers that also appear
// as text next to it, and carries those numbers in its aria-label.

export const COIN_TEAL = "#1CC29F";
export const COIN_ORANGE = "#FF652F";
export const COIN_INK = "#2E2E2E";
export const COIN_GRAY = "#9CA3AF";
const SETTLED_GRAY = "var(--color-neutral-300)"; // #D4D4D4 in light; follows surface in dark (#155)

/**
 * The S-curve disc at a teal area fraction (null = settled gray coin
 * with the S-gap outline). `children` renders in the center (net pill).
 */
export function CoinDisc({
  fraction,
  size,
  ariaLabel,
  children,
  className,
}: {
  fraction: number | null;
  size: number;
  ariaLabel: string;
  children?: ReactNode;
  className?: string;
}) {
  const settled = fraction === null;
  const geometry = settled ? null : coinGeometry(fraction);
  const clipId = useId();
  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={clsx("relative shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
        <defs>
          <clipPath id={clipId}>
            <circle cx="32" cy="32" r="28" />
          </clipPath>
        </defs>
        <circle cx="32" cy="32" r="28" fill={settled ? SETTLED_GRAY : COIN_TEAL} />
        {geometry?.orangePath && (
          <g clipPath={`url(#${clipId})`}>
            <path d={geometry.orangePath} fill={COIN_ORANGE} />
            {geometry.dividerPath && (
              <path d={geometry.dividerPath} fill="none" stroke="var(--color-white)" strokeWidth="3.2" />
            )}
          </g>
        )}
        {settled && (
          <path
            d="M 32 4 C 46 18 18 25 32 32 C 46 39 18 46 32 60"
            fill="none"
            stroke="var(--color-white)"
            strokeWidth="3.2"
          />
        )}
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
}

/**
 * Mini coin for one signed balance (friend row, group member). Tilts
 * from 50/50 toward the direction color by |net| relative to the
 * largest balance on the page; settled is the gray coin.
 */
export function MiniCoin({
  netCents,
  maxAbsCents,
  size = 46,
  ariaLabel,
}: {
  netCents: number;
  maxAbsCents: number;
  size?: number;
  ariaLabel: string;
}) {
  return (
    <CoinDisc fraction={miniCoinFraction(netCents, maxAbsCents)} size={size} ariaLabel={ariaLabel} />
  );
}

export interface SegmentedSlice extends CoinSlice {
  fill: string;
  opacity: number;
}

/**
 * Segmented disc: one wedge per slice with a white gap, center
 * overlay for the total. No slices = gray settled coin.
 */
export function SegmentedCoin({
  slices,
  size,
  ariaLabel,
  children,
  className,
}: {
  slices: SegmentedSlice[];
  size: number;
  ariaLabel: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={clsx("relative shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
        {slices.length === 0 ? (
          <>
            <circle cx="32" cy="32" r="28" fill={SETTLED_GRAY} />
            <path
              d="M 32 4 C 46 18 18 25 32 32 C 46 39 18 46 32 60"
              fill="none"
              stroke="var(--color-white)"
              strokeWidth="3.2"
            />
          </>
        ) : (
          slices.map((slice) => (
            <path
              key={slice.id}
              d={slicePath(slice.start, slice.end)}
              fill={slice.fill}
              fillOpacity={slice.opacity}
              stroke="var(--color-white)"
              strokeWidth={slices.length > 1 ? 1.6 : 0}
            />
          ))
        )}
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
}

/**
 * Center pill for a coin: optional direction/total label over the exact
 * amount. One shared component so every coin (dashboard, friend, group,
 * add-expense preview) sizes the same way (#181): the amount never
 * wraps, never abbreviates, and the type steps down as the formatted
 * string grows so the pill stays inside the coin instead of swallowing
 * it.
 */
export function CoinCenterPill({
  label,
  amount,
  coinSize,
  maxFontPx = 15,
  toneClass = "text-ink",
  labelAfter = false,
}: {
  label?: string;
  amount: string;
  coinSize: number;
  maxFontPx?: number;
  toneClass?: string;
  /** Preview coin reads amount over "Total"; balance coins read label first. */
  labelAfter?: boolean;
}) {
  const fontPx = coinPillFontSize(amount, coinSize, maxFontPx, 20);
  const labelEl = label ? (
    <span className="block whitespace-nowrap text-[10px] font-bold uppercase tracking-widest text-neutral-400">
      {label}
    </span>
  ) : null;
  return (
    <div
      data-coin-pill
className="rounded-full border border-neutral-200 bg-white px-2.5 py-1 text-center shadow-md"
    >
      {!labelAfter && labelEl}
      <span
        className={clsx("block whitespace-nowrap font-bold leading-tight tabular-nums", toneClass)}
        style={{ fontSize: fontPx }}
      >
        {amount}
      </span>
      {labelAfter && labelEl}
    </div>
  );
}
