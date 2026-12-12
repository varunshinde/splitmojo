import { Block, CardSkeleton, FormCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function GroupsLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <TitleSkeleton className="w-32" />
      <div className="grid gap-3 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i}>
            <div className="flex items-center gap-3">
              <Block className="h-9 w-9 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-1.5">
                <Block className="h-4 w-2/5" />
                <Block className="h-3 w-1/3" />
              </div>
              <Block className="h-4 w-16" />
            </div>
          </CardSkeleton>
        ))}
      </div>
      <FormCardSkeleton fields={2} />
    </SkeletonShell>
  );
}
