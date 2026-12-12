import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function DashboardLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <TitleSkeleton />
      <CardSkeleton className="grid grid-cols-2 p-0 text-center md:grid-cols-3">
        <div className="col-span-2 flex flex-col items-center border-b border-neutral-200 p-4 md:col-span-1 md:border-b-0 md:border-r">
          <Block className="h-3 w-16" />
          <Block className="mt-2 h-6 w-20" />
        </div>
        <div className="flex flex-col items-center border-r border-neutral-200 p-4">
          <Block className="h-3 w-16" />
          <Block className="mt-2 h-6 w-20" />
        </div>
        <div className="flex flex-col items-center p-4">
          <Block className="h-3 w-16" />
          <Block className="mt-2 h-6 w-20" />
        </div>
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
