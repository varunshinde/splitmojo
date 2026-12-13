import { FormCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function SettingsLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-6">
      <TitleSkeleton className="w-32" />
      <FormCardSkeleton fields={2} />
      <FormCardSkeleton fields={2} />
      <FormCardSkeleton fields={1} />
      <FormCardSkeleton fields={1} />
    </SkeletonShell>
  );
}
