import { useId, type ReactNode } from "react";
import { clsx } from "clsx";
import { coinGeometry, miniCoinFraction, slicePath, type CoinSlice } from "@/lib/split-coin";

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
const SETTLED_GRAY = "#D4D4D4";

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
              <path d={geometry.dividerPath} fill="none" stroke="#FFFFFF" strokeWidth="3.2" />
            )}
          </g>
        )}
        {settled && (
          <path
            d="M 32 4 C 46 18 18 25 32 32 C 46 39 18 46 32 60"
            fill="none"
            stroke="#FFFFFF"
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
              stroke="#FFFFFF"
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
              stroke="#FFFFFF"
              strokeWidth={slices.length > 1 ? 1.6 : 0}
            />
          ))
        )}
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
}
