import { Block, CardSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function SearchLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <TitleSkeleton className="w-32" />
      <CardSkeleton>
        <div className="grid gap-3 md:grid-cols-5">
          <Block className="h-16 w-full rounded-lg md:col-span-2" />
          <Block className="h-16 w-full rounded-lg" />
          <Block className="h-16 w-full rounded-lg" />
          <Block className="h-16 w-full rounded-lg" />
        </div>
        <Block className="mt-3 h-11 w-full rounded-lg sm:w-28" />
      </CardSkeleton>
      <CardSkeleton className="divide-y divide-neutral-100 p-2">
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </CardSkeleton>
    </SkeletonShell>
  );
}
