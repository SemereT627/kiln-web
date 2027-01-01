"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { AlertTriangle, Banknote, Eye, EyeOff, HandCoins, Layers, Package, Plus, Wallet, XCircle } from "lucide-react";
import { cn, formatNumber } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useUser } from "@/components/user-provider";
import { StockBadge } from "@/components/stock-badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { WaitingTray } from "@/components/dashboard/waiting-tray";
import { NumberStrip, type StripNumber } from "@/components/dashboard/number-strip";
import { SalesChartCard } from "@/components/dashboard/sales-chart-card";
import { LatestOrdersCard } from "@/components/dashboard/latest-orders-card";
import { TopProductsCard } from "@/components/dashboard/top-products-card";
import { SellThroughCard } from "@/components/dashboard/sell-through-card";
import { addisToday, sumRange, useSalesDays } from "@/components/dashboard/sales-data";
import { useNavGroups } from "@/hooks/use-nav-groups";

/** The fields of GET /api/ceramics this page reads. */
interface Ceramic {
  _id: string;
  name: string;
  productId: string;
  brand: string | null;
  size?: string | null;
  imageUrl?: string | null;
  currentStock: number;
  soldStock: number;
  pricePerUnit?: number | null;
  measurementUnit: string | null;
}

// Low = 1–5 units left, out = nothing left; everything above is in stock.
const LOW_STOCK_MAX = 5;

// Shared by the attention dialog rows. Status is carried by the icon chip
// + badge only.
function AlertRow({ item }: { item: Ceramic }) {
  const unit = item.measurementUnit || "m²";
  const outOfStock = item.currentStock <= 0;
  const AlertIcon = outOfStock ? XCircle : AlertTriangle;
  return (
    <Link
      href={`/inventory/${item._id}`}
      className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <div
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-lg",
          outOfStock
            ? "bg-destructive/10 text-destructive"
            : "bg-warning/15 text-warning-foreground dark:text-warning",
        )}
      >
        <AlertIcon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-tight truncate">{item.name}</p>
        <p className="text-xs text-muted-foreground mt-1 truncate">
          {item.brand}
          {item.size ? ` · ${item.size}` : ""}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        <span
          className={cn(
            "text-sm tabular-nums font-semibold",
            outOfStock && "text-muted-foreground",
          )}
        >
          {formatNumber(item.currentStock)} {unit}
        </span>
        <StockBadge stock={item.currentStock} />
      </div>
    </Link>
  );
}

// Solid blocks shaped like the real cards, on the same grid as the page.
function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-12 w-72 rounded-xl" />
      <Skeleton className="h-44 rounded-2xl" />
      <Skeleton className="h-20 rounded-2xl" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-88 rounded-2xl" />
        <Skeleton className="h-88 rounded-2xl" />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const t = useTranslations("Dashboard");
  const user = useUser();
  const isAdmin = user?.role === "admin";
  // Viewers can't read orders (GET /api/orders is admin + seller only).
  const canSeeOrders = !!user && user.role !== "viewer";
  const [valueRevealed, setValueRevealed] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const { waiting } = useNavGroups();

  const ceramics = useQuery({
    queryKey: ["ceramics", "all"],
    queryFn: async () => {
      const res = await fetch("/api/ceramics?limit=-1");
      if (!res.ok) throw new Error("Failed to fetch dashboard data");
      return res.json() as Promise<{ data: Ceramic[] }>;
    },
  });
  // Same key and URL as the Orders page.
  const credit = useQuery({
    queryKey: ["orders-outstanding-credit"],
    queryFn: async () => {
      const res = await fetch(
        "/api/orders?status=approved&paymentMethod=credit&paymentStatus=unpaid&limit=-1",
      );
      if (!res.ok) throw new Error("Failed to fetch outstanding credit");
      return res.json() as Promise<{ data: { outstandingTotal: number }[] }>;
    },
    enabled: isAdmin,
  });
  const sales = useSalesDays();

  if (ceramics.isLoading) return <DashboardSkeleton />;

  const data = ceramics.data?.data ?? [];
  const salesDays = sales.data?.days ?? [];
  const today = sales.data?.today ?? addisToday();
  const soldToday = sumRange(salesDays, today, today);

  const tiles = data.filter((i) => (i.measurementUnit || "m²") === "m²");
  const totalTileSold = tiles.reduce((a, i) => a + i.soldStock, 0);
  const tileStock = tiles.reduce((a, i) => a + Math.max(0, i.currentStock), 0);

  // Total stock value (qty × price_per_unit where available) — admin only.
  const totalStockValue = data.reduce(
    (acc, i) => (i.pricePerUnit != null ? acc + i.currentStock * i.pricePerUnit : acc),
    0,
  );

  // Low and out-of-stock products, worst first.
  const alerts = data
    .filter((i) => i.currentStock <= LOW_STOCK_MAX)
    .sort((a, b) => a.currentStock - b.currentStock);
  const outCount = alerts.filter((i) => i.currentStock <= 0).length;
  const running = alerts.filter((i) => i.currentStock > 0);

  // Tile sold vs in stock per size, biggest total first.
  const sizeMap = new Map<string, { sold: number; stock: number }>();
  for (const i of tiles) {
    const key = i.size || "—";
    const e = sizeMap.get(key) ?? { sold: 0, stock: 0 };
    e.sold += Math.max(0, i.soldStock);
    e.stock += Math.max(0, i.currentStock);
    sizeMap.set(key, e);
  }
  const sizes = [...sizeMap.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.sold + b.stock - (a.sold + a.stock));

  // A failed request shows a dash, never a false zero.
  const num = (ok: unknown, value: number) => (ok ? formatNumber(value, 0) : "—");
  const stock: StripNumber = {
    key: "stock", icon: Layers, tone: "blue", label: t("numbers.stock"),
    value: num(ceramics.data, tileStock), unit: "m²",
  };
  const tilesToday: StripNumber = {
    key: "tilesToday", icon: Package, tone: "orange", label: t("numbers.tilesToday"),
    value: num(sales.data, soldToday.sqm), unit: "m²",
  };
  const creditOrders = credit.data?.data ?? [];
  const numbers: StripNumber[] = isAdmin
    ? [
        {
          key: "today", icon: Banknote, tone: "green", label: t("numbers.soldToday"),
          value: num(sales.data, soldToday.revenue), unit: t("numbers.birr"),
        },
        stock,
        {
          key: "credit", icon: HandCoins, tone: "pink", label: t("numbers.credit"),
          value: num(credit.data, creditOrders.reduce((a, o) => a + o.outstandingTotal, 0)),
          unit: `/ ${t("numbers.creditOrders", { count: creditOrders.length })}`,
        },
        {
          // Only rendered once revealed, so it can't leak via screen readers.
          key: "value", icon: Wallet, tone: "orange", label: t("numbers.stockValue"),
          value: valueRevealed ? num(ceramics.data, totalStockValue) : "•••••",
          unit: t("numbers.birr"),
          action: (
            <button
              type="button"
              onClick={() => setValueRevealed((v) => !v)}
              aria-label={valueRevealed ? t("numbers.hide") : t("numbers.show")}
              className="-my-1 rounded p-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {valueRevealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
          ),
        },
      ]
    : [
        tilesToday,
        {
          key: "month", icon: Banknote, tone: "green", label: t("numbers.month"),
          value: num(sales.data, sumRange(salesDays, `${today.slice(0, 7)}-01`, today).sqm), unit: "m²",
        },
        stock,
        {
          key: "catalog", icon: Package, tone: "pink", label: t("numbers.catalog"),
          value: ceramics.data ? t("numbers.products", { count: data.length }) : "—",
        },
      ];

  const runningLow = running.length > 0 && (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/50 py-3 pr-3 pl-4">
      <div className="min-w-0 flex-1 basis-52">
        <p className="text-sm font-semibold">{t("latest.low")}</p>
        <p className="text-[12.5px] text-muted-foreground">
          {running.length > 2
            ? t("latest.lowText", {
                names: running.slice(0, 2).map((i) => i.name).join(", "),
                more: running.length - 2,
              })
            : running.map((i) => i.name).join(", ")}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={() => setAlertsOpen(true)}>
        {t("latest.see")}
      </Button>
    </div>
  );
  const topProducts = (
    <TopProductsCard
      totalSold={totalTileSold}
      products={tiles.map((i) => ({
        id: i._id,
        name: i.name,
        imageUrl: i.imageUrl ?? null,
        sold: i.soldStock,
      }))}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <>
            {isAdmin && (
              <Button asChild>
                <Link href="/sales">
                  <Plus />
                  {t("newSale")}
                </Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/inventory">
                <Package />
                {t("products")}
              </Link>
            </Button>
          </>
        }
      />
      {isAdmin && (
        <WaitingTray {...waiting} low={alerts.length} out={outCount} onOpenStock={() => setAlertsOpen(true)} />
      )}
      <NumberStrip numbers={numbers} />
      <div className="grid gap-4 xl:grid-cols-2">
        <SalesChartCard days={salesDays} today={today} isAdmin={isAdmin} />
        {canSeeOrders ? <LatestOrdersCard canReview={isAdmin || user?.role === "manager"} footer={runningLow} /> : topProducts}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {canSeeOrders && topProducts}
        <SellThroughCard sizes={sizes} />
      </div>

      <Dialog open={alertsOpen} onOpenChange={setAlertsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("attentionRequired.title")}</DialogTitle>
            <DialogDescription>{t("attentionRequired.description")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-100 divide-y overflow-y-auto pr-1">
            {alerts.map((item) => (
              <AlertRow key={item._id} item={item} />
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
