import { FormCardSkeleton, ListCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function FriendsLoading() {
  return (
    <SkeletonShell className="space-y-5">
      <TitleSkeleton className="w-32" />
      <FormCardSkeleton fields={1} />
      <ListCardSkeleton rows={5} />
    </SkeletonShell>
  );
}
