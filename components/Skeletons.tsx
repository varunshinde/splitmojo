import { clsx } from "clsx";
import type { ReactNode } from "react";

// Skeleton building blocks for route loading screens (app/**/loading.tsx).
// Each loading screen mirrors its page's real layout — same container widths,
// spacing, card radii and row heights — so content replaces the skeleton
// without layout shift. Blocks are neutral pulses; no brand color, so the
// skeleton reads as "not loaded yet", never as data.

export function SkeletonShell({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">Loading</span>
      <div aria-hidden="true" className="contents">
        {children}
      </div>
    </div>
  );
}

export function Block({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded bg-neutral-200", className)} />;
}

/** Page title placeholder matching the text-2xl font-bold headings. */
export function TitleSkeleton({ className }: { className?: string }) {
  return <Block className={clsx("h-8 w-44", className)} />;
}

/** Section heading placeholder matching font-semibold card titles. */
export function HeadingSkeleton({ className }: { className?: string }) {
  return <Block className={clsx("h-5 w-36", className)} />;
}

/** White card shell with the same chrome as components/ui Card. */
export function CardSkeleton({ className, children }: { className?: string; children?: ReactNode }) {
  return <div className={clsx("rounded-2xl border border-neutral-200/80 bg-white p-4", className)}>{children}</div>;
}

/** Avatar/coin + two text lines + right-aligned amount, like the person/expense rows. */
export function RowSkeleton({ className, coin = false }: { className?: string; coin?: boolean }) {
  return (
    <div className={clsx("flex min-h-[52px] items-center gap-3 px-2 py-2 md:min-h-12", className)}>
      <Block className={coin ? "h-[46px] w-[46px] shrink-0 rounded-full" : "h-9 w-9 shrink-0 rounded-full"} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Block className="h-4 w-2/5" />
        <Block className="h-3 w-1/4" />
      </div>
      <Block className="h-4 w-16 shrink-0" />
    </div>
  );
}

/** Card containing divided rows, like the list cards (divide-y p-2). */
export function ListCardSkeleton({ rows = 4, heading = false, coinRows = false }: { rows?: number; heading?: boolean; coinRows?: boolean }) {
  return (
    <CardSkeleton className="divide-y divide-neutral-100 p-2">
      {heading && (
        <div className="px-2 pb-1 pt-2">
          <HeadingSkeleton />
        </div>
      )}
      {Array.from({ length: rows }, (_, i) => (
        <RowSkeleton key={i} coin={coinRows} />
      ))}
    </CardSkeleton>
  );
}

/** Label + input field pair, matching the form inputs (h-11 mobile, h-10 desktop). */
export function FieldSkeleton({ className }: { className?: string }) {
  return (
    <div className={className}>
      <Block className="mb-1 h-4 w-24" />
      <Block className="h-11 w-full rounded-lg md:h-10" />
    </div>
  );
}

/** Form card: heading, fields, and a submit-button block. */
export function FormCardSkeleton({ fields = 3, className }: { fields?: number; className?: string }) {
  return (
    <CardSkeleton className={className}>
      <HeadingSkeleton className="mb-3" />
      <div className="space-y-3">
        {Array.from({ length: fields }, (_, i) => (
          <FieldSkeleton key={i} />
        ))}
        <Block className="h-11 w-32 rounded-lg md:h-9" />
      </div>
    </CardSkeleton>
  );
}
