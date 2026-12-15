import { Block, CardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell } from "@/components/Skeletons";

export default function GroupLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <div className="flex items-center gap-3">
        <Block className="h-12 w-12 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <Block className="h-8 w-56 max-w-full" />
          <Block className="h-5 w-72 max-w-full" />
          <Block className="h-3 w-32" />
        </div>
        <Block className="hidden h-11 w-32 shrink-0 rounded-lg sm:block" />
      </div>
      <Block className="h-12 w-full rounded-xl sm:w-[28rem]" />
      <CardSkeleton className="px-5 py-5">
        <div className="flex flex-col items-center gap-5 sm:flex-row">
          <Block className="h-32 w-32 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Block className="mx-auto h-4 w-40 sm:mx-0" />
            <Block className="mx-auto h-8 w-56 max-w-full sm:mx-0" />
            <Block className="mx-auto h-4 w-64 max-w-full sm:mx-0" />
          </div>
        </div>
        <div className="mt-5 flex gap-5 border-t border-neutral-100 pt-4">
          {[0, 1, 2, 3].map((i) => (
            <Block key={i} className="h-[52px] w-[52px] shrink-0 rounded-full" />
          ))}
        </div>
      </CardSkeleton>
      <div>
        <HeadingSkeleton className="mb-1 w-44" />
        <Block className="mb-2 h-4 w-64 max-w-full" />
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
    </SkeletonShell>
  );
}
