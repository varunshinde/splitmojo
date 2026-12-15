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
        <div className="flex flex-col items-center gap-5 rounded-2xl border border-neutral-200/80 bg-white px-5 py-5 sm:flex-row sm:gap-8">
          <Block className="h-[168px] w-[168px] shrink-0 rounded-full" />
          <div className="w-full min-w-0 flex-1">
            <RowSkeleton />
            <RowSkeleton />
            <RowSkeleton />
          </div>
        </div>
      </div>
      <div>
        <HeadingSkeleton className="mb-3 w-44" />
        <div className="flex items-end justify-between gap-2 rounded-2xl border border-neutral-200/80 bg-white px-5 py-5">
          {["h-8 w-8", "h-10 w-10", "h-9 w-9", "h-12 w-12", "h-14 w-14", "h-11 w-11"].map((size, index) => (
            <Block key={index} className={`shrink-0 rounded-full ${size}`} />
          ))}
        </div>
      </div>
    </SkeletonShell>
  );
}
