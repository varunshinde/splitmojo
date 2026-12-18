"use client";

import Link from "next/link";
import { CameraIcon, ScanReceiptButton } from "./ScanReceipt";

/* One action cluster, two equal doors into a new expense: Scan
   (teal primary — the fastest path, camera-first) and Add manually
   (ink). Used under the coin hero on the dashboard, group, and
   friend pages so scan is always one tap from wherever the user is,
   landing in a form with the right group/friend preselected.
   Replaces the old mid-dashboard scan banner, which duplicated the
   header Add menu. */

function PlusIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const doorClass =
  "flex min-h-[72px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-3 py-3 text-center transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:scale-[0.98]";

export function ScanActionCluster({
  scanLabel = "Scan a receipt",
  scanSublabel = "Fastest way to add",
  scanAriaLabel,
  scanDestination,
  addLabel = "Add expense",
  addSublabel = "Type it in",
  addAriaLabel,
  addHref = "/expenses/new",
}: {
  scanLabel?: string;
  scanSublabel?: string;
  /** Full context for screen readers, e.g. "Scan a receipt into Goa Trip"
   *  (the visible label may truncate a long group name). */
  scanAriaLabel?: string;
  scanDestination?: string;
  addLabel?: string;
  addSublabel?: string;
  addAriaLabel?: string;
  addHref?: string;
}) {
  return (
    <div className="flex gap-2.5" role="group" aria-label="Add an expense">
      <ScanReceiptButton
        destination={scanDestination}
        ariaLabel={scanAriaLabel ?? scanLabel}
        className={`${doorClass} bg-brand text-onbrand shadow-[0_10px_24px_rgba(28,194,159,0.35)] hover:bg-brand-dark`}
      >
        <CameraIcon className="h-6 w-6" />
        <span className="w-full truncate text-[15px] font-bold leading-tight">{scanLabel}</span>
        <span className="w-full truncate text-xs text-onbrand/85">{scanSublabel}</span>
      </ScanReceiptButton>
      <Link
        href={addHref}
        aria-label={addAriaLabel ?? addLabel}
        className={`${doorClass} bg-panel text-onbrand hover:opacity-90`}
      >
        <PlusIcon />
        <span className="w-full truncate text-[15px] font-bold leading-tight">{addLabel}</span>
        <span className="w-full truncate text-xs text-onbrand/75">{addSublabel}</span>
      </Link>
    </div>
  );
}
