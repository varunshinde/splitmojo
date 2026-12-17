import { Block, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

// Matches the page order (#146): title, period controls, hero,
// Where it went (coin + legend), expense list, Over time, then
// Spending rhythm + Who covered it.
export default function InsightsLoading() {
  return (
    <SkeletonShell className="mx-auto min-w-0 max-w-[60rem] space-y-8">
      <div className="space-y-2">
        <TitleSkeleton className="w-32" />
        <Block className="h-4 w-56" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Block className="h-12 w-44 rounded-xl" />
        <Block className="h-12 w-56 rounded-xl" />
      </div>
      <div className="space-y-2 rounded-2xl border border-neutral-200/80 bg-white px-5 py-5">
        <Block className="h-4 w-44" />
        <Block className="h-10 w-56" />
        <Block className="h-4 w-72 max-w-full" />
      </div>
      <div className="min-w-0">
        <HeadingSkeleton className="mb-2 w-32" />
        <Block className="mb-3 h-4 w-64 max-w-full" />
        <div className="flex min-w-0 flex-col items-center gap-5 rounded-2xl border border-neutral-200/80 bg-white px-5 py-5 sm:flex-row sm:items-start sm:gap-8">
          <Block className="h-[168px] w-[168px] shrink-0 rounded-full" />
          <div className="w-full min-w-0 flex-1">
            <RowSkeleton />
            <RowSkeleton />
            <RowSkeleton />
          </div>
        </div>
      </div>
      <div className="min-w-0">
        <HeadingSkeleton className="mb-2 w-36" />
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>
      <div className="min-w-0">
        <HeadingSkeleton className="mb-3 w-28" />
        <div className="flex items-end justify-between gap-2 rounded-2xl border border-neutral-200/80 bg-white px-5 py-5">
          {["h-8 w-8", "h-10 w-10", "h-9 w-9", "h-12 w-12", "h-14 w-14", "h-11 w-11"].map((size, index) => (
            <Block key={index} className={`shrink-0 rounded-full ${size}`} />
          ))}
        </div>
      </div>
      <div className="grid min-w-0 gap-8 lg:grid-cols-2">
        <div className="min-w-0">
          <HeadingSkeleton className="mb-3 w-40" />
          <div className="rounded-2xl border border-neutral-200/80 bg-white px-5 py-4">
            <RowSkeleton />
            <RowSkeleton />
          </div>
        </div>
        <div className="min-w-0">
          <HeadingSkeleton className="mb-3 w-36" />
          <div className="rounded-2xl border border-neutral-200/80 bg-white px-5 py-4">
            <RowSkeleton />
            <RowSkeleton />
          </div>
        </div>
      </div>
    </SkeletonShell>
  );
}
