import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function DashboardLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-8">
      <TitleSkeleton />
      <CardSkeleton className="px-5 py-6">
        <Block className="h-3 w-28" />
        <Block className="mt-2 h-10 w-80 max-w-full" />
        <Block className="mt-3 h-4 w-72 max-w-full" />
      </CardSkeleton>
      <div>
        <HeadingSkeleton className="mb-1 w-36" />
        <CardSkeleton className="divide-y divide-neutral-100 p-2">
          <RowSkeleton />
          <RowSkeleton />
        </CardSkeleton>
      </div>
      <div>
        <HeadingSkeleton className="mb-1 w-24" />
        <CardSkeleton className="divide-y divide-neutral-100 p-2">
          <RowSkeleton />
          <RowSkeleton />
          <RowSkeleton />
        </CardSkeleton>
      </div>
      <div>
        <HeadingSkeleton className="mb-1 w-24" />
        <CardSkeleton className="divide-y divide-neutral-100 p-2">
          <RowSkeleton />
          <RowSkeleton />
        </CardSkeleton>
      </div>
      <CardSkeleton className="px-5 py-5">
        <HeadingSkeleton className="w-32" />
        <Block className="mt-3 h-9 w-36" />
        <Block className="mt-2 h-4 w-72 max-w-full" />
      </CardSkeleton>
    </SkeletonShell>
  );
}
