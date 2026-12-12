import { Block, CardSkeleton, RowSkeleton, SkeletonShell } from "@/components/Skeletons";

export default function GroupLoading() {
  return (
    <SkeletonShell className="space-y-4">
      <div className="space-y-2">
        <Block className="h-8 w-56" />
        <Block className="h-4 w-40" />
      </div>
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="py-3">
            <RowSkeleton className="px-0 py-0" />
          </CardSkeleton>
        ))}
      </div>
      <CardSkeleton>
        <RowSkeleton className="px-0" />
        <RowSkeleton className="px-0" />
      </CardSkeleton>
    </SkeletonShell>
  );
}
