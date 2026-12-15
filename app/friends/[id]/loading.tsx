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
      {/* Pair-coin balance hero */}
      <CardSkeleton className="px-5 py-5">
        <div className="flex flex-col items-center gap-5 md:flex-row">
          <Block className="h-[190px] w-[190px] shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Block className="mx-auto h-10 w-64 max-w-full md:mx-0" />
            <Block className="mx-auto h-3 w-80 max-w-full md:mx-0" />
            <Block className="mx-auto h-4 w-56 max-w-full md:mx-0" />
          </div>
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
