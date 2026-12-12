import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function DashboardLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <TitleSkeleton />
      {/* Balance hero */}
      <CardSkeleton className="px-5 py-5">
        <Block className="h-3 w-28" />
        <Block className="mt-2 h-10 w-64 max-w-full" />
        <Block className="mt-3 h-4 w-72 max-w-full" />
      </CardSkeleton>
      {/* Needs-attention settle cards */}
      <div className="space-y-2">
        <HeadingSkeleton className="w-36" />
        {[0, 1].map((i) => (
          <CardSkeleton key={i} className="flex items-center gap-3 px-4 py-3">
            <Block className="h-10 w-10 shrink-0 rounded-full" />
            <Block className="h-4 w-4 shrink-0" />
            <Block className="h-10 w-10 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Block className="h-4 w-2/5" />
              <Block className="h-5 w-24" />
            </div>
            <Block className="h-11 w-24 shrink-0 rounded-lg md:h-9" />
          </CardSkeleton>
        ))}
      </div>
      {/* Diverging balance rows */}
      <CardSkeleton>
        <HeadingSkeleton className="mb-2 w-24" />
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </CardSkeleton>
      <CardSkeleton>
        <HeadingSkeleton className="mb-2" />
        <RowSkeleton />
        <RowSkeleton />
      </CardSkeleton>
      <CardSkeleton>
        <HeadingSkeleton className="mb-3" />
        <div className="grid gap-6 md:grid-cols-2">
          <Block className="h-48 w-full rounded-lg" />
          <Block className="h-48 w-full rounded-lg" />
        </div>
      </CardSkeleton>
    </SkeletonShell>
  );
}
