import { Skeleton } from "@/components/ui/skeleton";

// Shown the moment a nav link is clicked, while the next page loads; it also
// lets Next prefetch dashboard routes up to this boundary. Mirrors PageLayout.
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="grid gap-4 xl:h-full xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]"
    >
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 rounded-[20px]" />
        <Skeleton className="h-56 rounded-[20px]" />
      </div>
      <Skeleton className="h-96 rounded-[20px] xl:h-full" />
    </div>
  );
}
