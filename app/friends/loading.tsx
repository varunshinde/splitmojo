import { FormCardSkeleton, ListCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function FriendsLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <TitleSkeleton className="w-32" />
      <FormCardSkeleton fields={1} />
      <ListCardSkeleton rows={5} coinRows />
    </SkeletonShell>
  );
}
