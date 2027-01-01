"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChevronRight, ClipboardCheck, PackageMinus, Undo2, Users, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TILE =
  "relative block w-full rounded-xl bg-card/80 p-3 text-left sm:p-4 sm:pr-9 shadow-soft outline-none transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-ring";

/** Admin's jobs for the day: four counts, each opening the place to deal with it. */
export function WaitingTray({
  orders,
  returns,
  people,
  low,
  out,
  onOpenStock,
}: {
  orders: number;
  returns: number;
  people: number;
  /** Products low or out of stock; `out` is how many of them are fully out. */
  low: number;
  out: number;
  onOpenStock: () => void;
}) {
  const t = useTranslations("Dashboard.waiting");
  const jobs: { key: string; icon: LucideIcon; color: string; title: string; hint: string; href?: string }[] = [
    { key: "orders", icon: ClipboardCheck, color: "text-[#3b7bea]", title: t("orders", { count: orders }), hint: t("ordersHint"), href: "/orders" },
    { key: "returns", icon: Undo2, color: "text-[#1fa971]", title: t("returns", { count: returns }), hint: t("returnsHint"), href: "/orders" },
    { key: "stock", icon: PackageMinus, color: "text-[#e4803a]", title: t("stock", { count: low }), hint: t("stockHint", { out }) },
    { key: "people", icon: Users, color: "text-[#cf3f7f]", title: t("people", { count: people }), hint: t("peopleHint"), href: "/admin/users" },
  ];

  return (
    <section className="rounded-2xl bg-tray p-3">
      <h2 className="text-[14.5px] font-semibold tracking-[-0.012em]">{t("title")}</h2>
      <div className="mt-2.5 grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        {jobs.map((job) => {
          const body = (
            <>
              <span className={cn("flex size-8.5 items-center justify-center rounded-lg bg-popover shadow-soft", job.color)}>
                <job.icon className="size-4.25" strokeWidth={1.8} />
              </span>
              <span className="mt-3 block text-sm font-semibold">{job.title}</span>
              <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">{job.hint}</span>
              <ChevronRight className="absolute top-4 right-3 size-4.25 text-muted-foreground" aria-hidden="true" />
            </>
          );
          return job.href ? (
            <Link key={job.key} href={job.href} className={TILE}>
              {body}
            </Link>
          ) : (
            <button key={job.key} type="button" onClick={onOpenStock} disabled={low === 0} className={TILE}>
              {body}
            </button>
          );
        })}
      </div>
    </section>
  );
}
