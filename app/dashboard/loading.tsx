import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function DashboardLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <TitleSkeleton />
      <CardSkeleton className="grid grid-cols-3 divide-x divide-neutral-200 p-0 text-center">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col items-center p-4">
            <Block className="h-3 w-16" />
            <Block className="mt-2 h-6 w-20" />
          </div>
        ))}
      </CardSkeleton>
      <CardSkeleton>
        <HeadingSkeleton className="mb-3" />
        <div className="grid gap-6 md:grid-cols-2">
          <Block className="h-48 w-full rounded-lg" />
          <Block className="h-48 w-full rounded-lg" />
        </div>
      </CardSkeleton>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <CardSkeleton key={i}>
            <HeadingSkeleton className="mb-2 w-24" />
            <RowSkeleton />
            <RowSkeleton />
            <RowSkeleton />
          </CardSkeleton>
        ))}
      </div>
      <CardSkeleton>
        <HeadingSkeleton className="mb-2" />
        <RowSkeleton />
        <RowSkeleton />
      </CardSkeleton>
    </SkeletonShell>
  );
}
