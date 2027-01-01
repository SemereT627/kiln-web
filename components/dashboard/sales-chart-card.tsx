"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn, formatNumber } from "@/lib/utils";
import { CardLink, DashCard } from "@/components/dashboard/chart-card";
import { buildBuckets, type Bucket, type Period, type SalesDay } from "@/components/dashboard/sales-data";

const PERIODS: Period[] = ["daily", "weekly", "monthly", "annually"];
const AXIS = { tickLine: false, axisLine: false, fontSize: 11.5, tick: { fill: "var(--muted-foreground)" } } as const;
const short = (v: number) =>
  v >= 1e6 ? `${formatNumber(v / 1e6, v % 1e6 ? 1 : 0)}M` : v >= 1e3 ? `${formatNumber(v / 1e3, 0)}k` : String(v);

/**
 * Sales per day, week, month or year. Admins see birr as bars (left axis) and
 * tiles as a line (right axis); everyone else sees tiles only, as bars.
 */
export function SalesChartCard({ days, today, isAdmin }: { days: SalesDay[]; today: string; isAdmin: boolean }) {
  const t = useTranslations("Dashboard.sales");
  const [period, setPeriod] = useState<Period>("daily");
  const buckets = buildBuckets(days, period, today);

  return (
    <DashCard title={t("title")} action={<CardLink href="/sales/log">{t("all")}</CardLink>}>
      <div role="group" aria-label={t("periodAria")} className="mb-3 inline-flex rounded-full bg-secondary p-0.75">
        {PERIODS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={period === p}
            onClick={() => setPeriod(p)}
            className={cn(
              "rounded-full px-3 py-1.5 text-[13px] leading-none font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
              period === p && "bg-card text-foreground shadow-soft",
            )}
          >
            {t(p)}
          </button>
        ))}
      </div>
      <div className="h-62">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={buckets} margin={{ top: 8, right: 0, left: 0, bottom: 0 }} barCategoryGap="14%">
            <defs>
              <linearGradient id="sales-bar" x2="0" y2="1">
                <stop stopColor="var(--chart-1)" stopOpacity={0.34} />
                <stop offset="1" stopColor="var(--chart-1)" stopOpacity={0.1} />
              </linearGradient>
            </defs>
            <CartesianGrid yAxisId="bar" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" minTickGap={18} {...AXIS} />
            <YAxis yAxisId="bar" width={42} tickFormatter={short} {...AXIS} />
            {isAdmin && <YAxis yAxisId="line" orientation="right" width={38} tickFormatter={short} {...AXIS} />}
            <Tooltip
              cursor={{ fill: "var(--foreground)", fillOpacity: 0.04 }}
              content={({ active, payload }) => {
                const b = payload?.[0]?.payload as Bucket | undefined;
                if (!active || !b) return null;
                return (
                  <div className="rounded-xl bg-ink px-3 py-2.5 text-xs text-ink-foreground shadow-lg">
                    <p className="opacity-75">{b.fullLabel}</p>
                    {b.tx === 0 ? (
                      <p className="mt-1 font-medium">{t("none")}</p>
                    ) : (
                      <>
                        {isAdmin && (
                          <p className="mt-1">
                            {t("birr")}: <b className="font-semibold">{formatNumber(b.revenue, 0)}</b>
                          </p>
                        )}
                        <p className="mt-1">
                          {t("sqm")}: <b className="font-semibold">{formatNumber(b.sqm, 1)}</b>
                        </p>
                        <p className="mt-1 opacity-75">{t("tooltipTx", { count: b.tx })}</p>
                      </>
                    )}
                  </div>
                );
              }}
            />
            <Bar
              yAxisId="bar"
              dataKey={isAdmin ? "revenue" : "sqm"}
              fill="url(#sales-bar)"
              stroke="var(--chart-1)"
              strokeOpacity={0.45}
              radius={[3, 3, 0, 0]}
              maxBarSize={48}
              isAnimationActive={false}
            />
            {isAdmin && (
              <Line
                yAxisId="line"
                dataKey="sqm"
                stroke="#27a567"
                strokeWidth={1.8}
                dot={false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 pt-2 text-[12.5px] font-medium">
        <span className="flex items-center gap-2">
          <span className="size-3.5 rounded border border-chart-1/45 bg-chart-1/20" />
          {isAdmin ? t("birr") : t("sqm")}
        </span>
        {isAdmin && (
          <span className="flex items-center gap-2">
            <span className="h-0.5 w-4 bg-[#27a567]" />
            {t("sqm")}
          </span>
        )}
      </div>
    </DashCard>
  );
}
