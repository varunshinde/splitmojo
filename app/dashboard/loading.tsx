import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function DashboardLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-8">
      <TitleSkeleton />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-8">
          <CardSkeleton className="px-5 py-6">
            <div className="flex flex-col items-center">
              <Block className="h-8 w-72 max-w-full" />
              <Block className="mt-4 h-[220px] w-[220px] rounded-full md:h-[240px] md:w-[240px]" />
              <Block className="mt-4 h-4 w-64 max-w-full" />
              <Block className="mt-2 h-3 w-52 max-w-full" />
            </div>
          </CardSkeleton>
          <div className="flex gap-2.5" aria-hidden="true">
            <Block className="min-h-[72px] flex-1 rounded-2xl" />
            <Block className="min-h-[72px] flex-1 rounded-2xl" />
          </div>
          <div>
            <HeadingSkeleton className="mb-1 w-36" />
            <CardSkeleton className="divide-y divide-neutral-100 p-2">
              <RowSkeleton />
              <RowSkeleton />
            </CardSkeleton>
          </div>
        </div>
        <div className="min-w-0 space-y-8">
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
        </div>
      </div>
    </SkeletonShell>
  );
}
