import { Block, CardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function SettleLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-xl space-y-4">
      <TitleSkeleton className="w-36" />
      {[0, 1, 2].map((i) => (
        <CardSkeleton key={i} className="flex flex-wrap items-center gap-3">
          <Block className="h-8 w-8 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Block className="h-4 w-2/5" />
            <Block className="h-3 w-1/3" />
          </div>
          <Block className="h-9 w-28 rounded-lg" />
        </CardSkeleton>
      ))}
    </SkeletonShell>
  );
}
