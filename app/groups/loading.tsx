import { CardSkeleton, FormCardSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function GroupsLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <TitleSkeleton className="w-32" />
      <CardSkeleton className="divide-y divide-neutral-100 p-2">
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </CardSkeleton>
      <FormCardSkeleton fields={4} />
    </SkeletonShell>
  );
}
