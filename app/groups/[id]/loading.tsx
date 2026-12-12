import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell } from "@/components/Skeletons";

export default function GroupLoading() {
  return (
    <SkeletonShell className="space-y-4">
      <div className="flex items-center gap-3">
        <Block className="h-12 w-12 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <Block className="h-8 w-56 max-w-full" />
          <Block className="h-4 w-64 max-w-full" />
        </div>
        <Block className="hidden h-9 w-32 shrink-0 rounded-lg sm:block" />
      </div>
      {/* Tab bar */}
      <div className="flex flex-wrap gap-1.5">
        {["w-24", "w-20", "w-24", "w-20", "w-24", "w-20"].map((w, i) => (
          <Block key={i} className={`h-11 rounded-lg md:h-8 ${w}`} />
        ))}
      </div>
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="py-3">
            <RowSkeleton className="px-0 py-0" />
          </CardSkeleton>
        ))}
      </div>
      <CardSkeleton>
        <HeadingSkeleton className="mb-2" />
        <RowSkeleton className="px-0" />
        <RowSkeleton className="px-0" />
      </CardSkeleton>
    </SkeletonShell>
  );
}
