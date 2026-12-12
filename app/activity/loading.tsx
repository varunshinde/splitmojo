import { ListCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function ActivityLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <TitleSkeleton className="w-32" />
      <ListCardSkeleton rows={6} />
    </SkeletonShell>
  );
}
