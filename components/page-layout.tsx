import { cn } from "@/lib/utils";

/**
 * Frame for every page inside the work area. Default: `aside` (title, filters,
 * summary numbers) across the top and the table below it, filling the rest of
 * the window on wide screens and scrolling inside. `columns`: `aside` is a
 * narrow left column instead, for pages that keep something beside the main
 * content (cart, product photo). Below xl everything stacks and scrolls.
 */
export function PageLayout({
  aside,
  children,
  columns,
  className,
}: {
  aside: React.ReactNode;
  children: React.ReactNode;
  columns?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "xl:h-full",
        columns
          ? "grid gap-4 xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)]"
          : "flex flex-col gap-4",
        className,
      )}
    >
      <aside
        className={cn(
          "flex min-w-0 shrink-0 flex-col gap-4",
          columns && "no-scrollbar xl:min-h-0 xl:overflow-y-auto",
        )}
      >
        {aside}
      </aside>
      <div className="no-scrollbar flex min-w-0 flex-1 flex-col gap-4 xl:min-h-0 xl:overflow-y-auto">
        {children}
      </div>
    </div>
  );
}

/** White strip of filters and search above a table; wraps on small screens. */
export function FilterBar({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex flex-wrap items-center gap-2.5 rounded-2xl bg-card p-3 shadow-soft">
      {children}
    </section>
  );
}
