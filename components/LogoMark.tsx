"use client";

import { useId } from "react";

/**
 * The Split Coin logo, inline so the S-curve gap follows the surface
 * behind it (owner rule, Dec 18 2026: exact logo, gap = surface color
 * everywhere). Teal/orange are the exact brand fills in both themes;
 * the gap stroke is currentColor — callers set the text color to the
 * surface token (text-white on cards/headers, text-panel on the
 * always-dark AuthShell panel, text-app on the app background).
 * Geometry is identical to public/logo-mark.svg.
 */
export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  const clipId = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="SplitMojo logo" className={className}>
      <defs>
        <clipPath id={clipId}>
          <circle cx="32" cy="32" r="28" />
        </clipPath>
      </defs>
      <circle cx="32" cy="32" r="28" fill="#1CC29F" />
      <g clipPath={`url(#${clipId})`}>
        <path d="M32 4 A28 28 0 0 1 32 60 A14 14 0 0 1 32 32 A14 14 0 0 0 32 4 Z" fill="#FF652F" />
        <path d="M32 60 A14 14 0 0 1 32 32 A14 14 0 0 0 32 4" fill="none" stroke="currentColor" strokeWidth="3.2" />
      </g>
    </svg>
  );
}
