import { ListCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function ActivityLoading() {
  return (
    <SkeletonShell className="space-y-4">
      <TitleSkeleton className="w-32" />
      <ListCardSkeleton rows={6} />
    </SkeletonShell>
  );
}
