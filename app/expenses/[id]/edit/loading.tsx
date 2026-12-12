import { Block, CardSkeleton, FieldSkeleton, SkeletonShell } from "@/components/Skeletons";

export default function EditExpenseLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-2xl space-y-4">
      <Block className="h-7 w-44" />
      <CardSkeleton>
        <div className="space-y-3">
          <FieldSkeleton />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <FieldSkeleton />
            <FieldSkeleton />
            <FieldSkeleton className="col-span-2 sm:col-span-1" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <FieldSkeleton />
            <FieldSkeleton />
          </div>
          <FieldSkeleton />
          <Block className="h-11 w-32 rounded-lg md:h-9" />
        </div>
      </CardSkeleton>
    </SkeletonShell>
  );
}
