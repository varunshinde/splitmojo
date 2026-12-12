import { FormCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function FeedbackLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-xl space-y-4">
      <TitleSkeleton className="w-36" />
      <FormCardSkeleton fields={2} className="p-5" />
    </SkeletonShell>
  );
}
