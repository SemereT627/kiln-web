import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

/**
 * Semantic only — pick the variant that matches what the number *means*,
 * not whatever color looks nice next to the others. See lib/utils.ts /
 * globals.css for the underlying success/warning/danger/info tokens.
 */
export type StatCardVariant = "neutral" | "primary" | "success" | "warning" | "danger" | "info";

const STAT_ICON_STYLES: Record<StatCardVariant, string> = {
  neutral: "bg-secondary text-muted-foreground",
  primary: "bg-accent text-accent-foreground",
  success: "bg-success/10 text-success",
  warning: "bg-warning/15 text-warning-foreground dark:text-warning",
  danger: "bg-destructive/10 text-destructive",
  info: "bg-info/10 text-info",
};

export function StatCard({
  title,
  value,
  subtext,
  icon: Icon,
  variant,
  action,
}: {
  title: string;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  icon: LucideIcon;
  variant: StatCardVariant;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3.5 rounded-2xl bg-card px-4 py-4 shadow-soft">
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-[9px]",
          STAT_ICON_STYLES[variant],
        )}
      >
        <Icon className="size-5" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] text-muted-foreground">{title}</p>
        <div className="text-lg leading-snug font-semibold tracking-[-0.02em]">{value}</div>
        {subtext && <p className="text-xs text-muted-foreground">{subtext}</p>}
      </div>
      {action}
    </div>
  );
}
