import { Block, CardSkeleton, RowSkeleton, SkeletonShell } from "@/components/Skeletons";

export default function FriendLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <div className="flex items-center gap-3">
        <Block className="h-12 w-12 shrink-0 rounded-full" />
        <div className="space-y-2">
          <Block className="h-8 w-48" />
          <Block className="h-4 w-32" />
        </div>
      </div>
      <CardSkeleton className="flex flex-wrap items-center gap-3">
        <Block className="h-6 w-56" />
        <Block className="ml-auto h-9 w-40 rounded-lg" />
      </CardSkeleton>
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="py-3">
            <RowSkeleton className="px-0 py-0" />
          </CardSkeleton>
        ))}
      </div>
    </SkeletonShell>
  );
}
