"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, UserRound, X } from "lucide-react";
import { formatNumber } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { CardLink, DashCard } from "@/components/dashboard/chart-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface LatestOrder {
  id: string;
  status: "pending" | "approved" | "rejected";
  paymentMethod: "cash" | "bank_transfer" | "credit";
  sellerName: string | null;
  outstandingTotal: number;
}

function CheckMark({ status, label }: { status: LatestOrder["status"]; label: string }) {
  const look = {
    approved: "bg-[#0aa86d] text-white",
    pending: "border-[1.5px] border-muted-foreground/40",
    rejected: "bg-destructive text-white",
  }[status];
  return (
    <span role="img" aria-label={label} title={label} className={`inline-grid size-4.5 place-items-center rounded-[5px] ${look}`}>
      {status === "approved" && <Check className="size-3" strokeWidth={3} />}
      {status === "rejected" && <X className="size-3" strokeWidth={3} />}
    </span>
  );
}

/** Last five orders (a seller's own) with a check mark; `footer` sits below. */
export function LatestOrdersCard({ canReview, footer }: { canReview: boolean; footer?: React.ReactNode }) {
  const t = useTranslations("Dashboard.latest");
  // Starts with "orders", so approving an order anywhere refreshes it.
  const { data, isLoading } = useQuery({
    queryKey: ["orders", "latest"],
    queryFn: async () => {
      const res = await fetch("/api/orders?limit=5");
      if (!res.ok) throw new Error("Failed to fetch orders");
      return res.json() as Promise<{ data: LatestOrder[] }>;
    },
  });
  const orders = data?.data ?? [];

  return (
    <DashCard title={t("title")} action={canReview ? <CardLink href="/orders">{t("all")}</CardLink> : undefined}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("seller")}</TableHead>
            <TableHead>{t("total")}</TableHead>
            <TableHead className="max-sm:hidden">{t("payment")}</TableHead>
            <TableHead className="text-center">{t("checked")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map((o) => (
            <TableRow key={o.id} className="border-0">
              <TableCell>
                <span className="flex items-center gap-2.5 font-medium">
                  <UserRound className="size-4.25 shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
                  <span className="max-w-44 truncate">{o.sellerName ?? "—"}</span>
                </span>
              </TableCell>
              <TableCell>
                <span className="rounded-full bg-accent px-2.5 py-1 text-[13px] font-medium text-accent-foreground">
                  {formatNumber(o.outstandingTotal, 0)}
                </span>
              </TableCell>
              <TableCell className="max-sm:hidden">{t(o.paymentMethod)}</TableCell>
              <TableCell className="text-center">
                <CheckMark status={o.status} label={t(o.status)} />
              </TableCell>
            </TableRow>
          ))}
          {orders.length === 0 && (
            <TableRow className="border-0">
              <TableCell colSpan={4} className="text-muted-foreground">
                {isLoading ? <Skeleton className="h-4 w-40" /> : t("empty")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {footer}
    </DashCard>
  );
}
