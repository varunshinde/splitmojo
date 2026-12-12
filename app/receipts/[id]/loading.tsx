import { Block, CardSkeleton, FormCardSkeleton, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function ReceiptLoading() {
  return (
    <SkeletonShell className="space-y-4">
      <TitleSkeleton className="w-72" />
      <CardSkeleton>
        <HeadingSkeleton className="mb-2" />
        <Block className="h-48 w-full rounded-lg" />
      </CardSkeleton>
      <CardSkeleton>
        <HeadingSkeleton className="mb-2" />
        <RowSkeleton className="px-0" />
        <RowSkeleton className="px-0" />
        <RowSkeleton className="px-0" />
      </CardSkeleton>
      <FormCardSkeleton fields={2} />
    </SkeletonShell>
  );
}
