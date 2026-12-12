import { Block, CardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function SettleLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <TitleSkeleton className="w-36" />
      <Block className="h-4 w-80 max-w-full" />
      {[0, 1, 2].map((i) => (
        <CardSkeleton key={i} className="flex flex-wrap items-center gap-3">
          <Block className="h-9 w-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Block className="h-4 w-2/5" />
            <Block className="h-4 w-1/3" />
          </div>
          <Block className="h-11 w-full rounded-lg sm:w-56" />
        </CardSkeleton>
      ))}
    </SkeletonShell>
  );
}
