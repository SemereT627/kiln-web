import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES = {
  green: "bg-[#eefbf6] text-[#1fb27e] dark:bg-[#1fb27e]/15",
  blue: "bg-[#eaf2ff] text-[#3b7bea] dark:bg-[#3b7bea]/20",
  pink: "bg-[#f9e7ef] text-[#cf3f7f] dark:bg-[#cf3f7f]/20 dark:text-[#ef79ab]",
  orange: "bg-[#fff6e2] text-[#e4803a] dark:bg-[#e4803a]/15",
};

export interface StripNumber {
  key: string;
  icon: LucideIcon;
  tone: keyof typeof TONES;
  label: string;
  value: React.ReactNode;
  unit?: React.ReactNode;
  action?: React.ReactNode;
}

/** One white panel with up to four headline numbers side by side. */
export function NumberStrip({ numbers }: { numbers: StripNumber[] }) {
  return (
    <dl className="grid grid-cols-1 gap-y-4 rounded-2xl bg-card px-2 py-5 shadow-soft min-[420px]:grid-cols-2 xl:grid-cols-4">
      {numbers.map((n, i) => (
        <div
          key={n.key}
          className={cn(
            "flex min-w-0 items-center gap-3.5 px-4",
            i % 2 === 1 && "min-[420px]:border-l",
            i === 2 && "xl:border-l",
          )}
        >
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[9px]", TONES[n.tone])}>
            <n.icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <dt className="flex items-center gap-1 text-[12.5px] text-muted-foreground">
              {n.label}
              {n.action}
            </dt>
            <dd className="text-lg leading-snug font-semibold tracking-[-0.02em]">
              {n.value} {n.unit && <span className="text-muted-foreground">{n.unit}</span>}
            </dd>
          </div>
        </div>
      ))}
    </dl>
  );
}
