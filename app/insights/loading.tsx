import { Block, HeadingSkeleton, RowSkeleton, SkeletonShell, TitleSkeleton } from "@/components/Skeletons";

export default function InsightsLoading() {
  return (
    <SkeletonShell className="mx-auto max-w-[60rem] space-y-8">
      <div className="space-y-2">
        <TitleSkeleton className="w-32" />
        <Block className="h-4 w-56" />
      </div>
      <Block className="h-12 w-full rounded-xl sm:w-96" />
      <div className="space-y-2">
        <Block className="h-10 w-44" />
        <Block className="h-4 w-56" />
      </div>
      <div>
        <HeadingSkeleton className="mb-2 w-32" />
        <RowSkeleton />
        <RowSkeleton />
        <RowSkeleton />
      </div>
      <div>
        <HeadingSkeleton className="mb-3 w-36" />
        <div className="flex h-48 items-end gap-3">
          {["h-16", "h-24", "h-20", "h-32", "h-28", "h-40"].map((height, index) => (
            <Block key={index} className={`flex-1 rounded-t-md ${height}`} />
          ))}
        </div>
      </div>
    </SkeletonShell>
  );
}
