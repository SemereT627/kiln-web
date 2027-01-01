import { Skeleton } from "@/components/ui/skeleton";

// Shown the moment a nav link is clicked, while the next page loads; it also
// lets Next prefetch dashboard routes up to this boundary. Mirrors PageLayout.
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-4 xl:h-full">
      <Skeleton className="h-12 w-72 rounded-xl" />
      <Skeleton className="h-15 rounded-2xl" />
      <Skeleton className="h-96 rounded-2xl xl:h-auto xl:flex-1" />
    </div>
  );
}
