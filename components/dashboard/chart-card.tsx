import Link from "next/link";
import { cn } from "@/lib/utils";

/** White dashboard panel: title, optional muted subtitle, action on the right. */
export function DashCard({
  title,
  subtitle,
  action,
  className,
  contentClassName,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col rounded-2xl bg-card px-3.5 py-3.5 text-card-foreground shadow-soft",
        className,
      )}
    >
      <header className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 truncate text-[14.5px] font-semibold tracking-[-0.012em]">
          {title}
          {subtitle && <span className="ml-2 text-xs font-normal text-muted-foreground">{subtitle}</span>}
        </h2>
        {action}
      </header>
      <div className={cn("mt-3 min-h-0 flex-1", contentClassName)}>{children}</div>
    </section>
  );
}

/** Blue text link at the right of a panel's title. */
export function CardLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="shrink-0 rounded text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </Link>
  );
}
