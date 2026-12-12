import { Block, CardSkeleton, RowSkeleton, SkeletonShell } from "@/components/Skeletons";

export default function FriendLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <div className="flex items-center gap-3">
        <Block className="h-12 w-12 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-2">
          <Block className="h-8 w-48 max-w-full" />
          <Block className="h-4 w-32" />
        </div>
        <Block className="hidden h-9 w-32 shrink-0 rounded-lg sm:block" />
      </div>
      {/* Directional balance hero */}
      <CardSkeleton className="px-5 py-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex shrink-0 items-center gap-1.5">
            <Block className="h-12 w-12 rounded-full" />
            <Block className="h-4 w-4" />
            <Block className="h-12 w-12 rounded-full" />
          </div>
          <div className="min-w-0 flex-1 basis-48 space-y-2">
            <Block className="h-4 w-32" />
            <Block className="h-10 w-44 max-w-full" />
            <Block className="h-3 w-64 max-w-full" />
          </div>
          <Block className="hidden h-11 w-56 shrink-0 rounded-lg md:block" />
        </div>
      </CardSkeleton>
      {/* Running-balance ledger */}
      <div className="space-y-2">
        <Block className="ml-1 h-4 w-28" />
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="py-3">
            <RowSkeleton className="px-0 py-0" />
          </CardSkeleton>
        ))}
      </div>
    </SkeletonShell>
  );
}
