import { Block, CardSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function SearchLoading() {
  return (
    <SkeletonShell className="space-y-4">
      <TitleSkeleton className="w-64" />
      <div className="grid gap-2 md:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Block key={i} className="h-10 w-full rounded-lg" />
        ))}
      </div>
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <CardSkeleton key={i} className="py-3">
            <RowSkeleton className="px-0 py-0" />
          </CardSkeleton>
        ))}
      </div>
    </SkeletonShell>
  );
}
