import { cn } from "@/lib/utils";

/**
 * Page title + description with the page's main actions on the right.
 * `children` (search, notices) sit in a row below.
 */
export function PageHeader({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex shrink-0 flex-col gap-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-medium tracking-[-0.032em]">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 empty:hidden">{actions}</div>}
      </div>
      {/* Fields here sit on the grey page, not on a white card. */}
      {children && <div className="**:data-[slot=input]:bg-card">{children}</div>}
    </div>
  );
}
