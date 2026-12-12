import { FormCardSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function NewExpenseLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-xl space-y-4">
      <TitleSkeleton className="w-52" />
      <FormCardSkeleton fields={5} className="p-5" />
    </SkeletonShell>
  );
}
