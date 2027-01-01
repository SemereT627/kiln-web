import Link from "next/link";
import {
  Banknote,
  CalendarDays,
  Languages,
  Layers,
  Ruler,
  Smartphone,
  Undo2,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PublicFrame } from "@/components/marketing/public-frame";
import { TileBoard } from "@/components/marketing/tile-board";

// What the shop actually does with Kiln, in the order a day runs.
const workflows = [
  {
    icon: Layers,
    color: "text-[#3b7bea]",
    title: "Stock that adds itself up",
    body: "Restocks, adjustments, returns and sales each move the count. Nobody types a stock number, so the figure on screen is the one on the shelf.",
  },
  {
    icon: Smartphone,
    color: "text-[#1fb27e]",
    title: "Sales from the floor, signal or not",
    body: "Sellers record sales and orders on their phone beside the customer. If the connection drops, they keep working and it syncs when it's back.",
  },
  {
    icon: Wallet,
    color: "text-[#cf3f7f] dark:text-[#ef79ab]",
    title: "Credit you can follow up",
    body: "Credit and bank-transfer orders wait for an admin before stock is taken off. Unpaid credit stays on the list until the money arrives.",
  },
  {
    icon: Undo2,
    color: "text-[#e4803a]",
    title: "Returns that don't rewrite history",
    body: "Take back part of an order and the tiles go back into stock. The original sale stays as it was, so the books still match.",
  },
];

const localFit = [
  { icon: Banknote, title: "Priced in birr", body: "Prices, totals and outstanding credit in ETB." },
  {
    icon: CalendarDays,
    title: "Both calendars",
    body: "Ethiopian dates shown beside Gregorian, and sales importable by Ethiopian date.",
  },
  { icon: Languages, title: "Amharic and English", body: "Each person picks their language." },
  {
    icon: Ruler,
    title: "The right unit for each product",
    body: "Square metres for tiles, metres for skirting, pieces for the rest.",
  },
];

const H2 = "text-xl font-semibold tracking-[-0.03em] text-balance sm:text-2xl";

export default function LandingPage() {
  return (
    <PublicFrame
      action={
        <Button asChild variant="outline" className="h-11 px-4 md:h-9">
          <Link href="/login">Sign in</Link>
        </Button>
      }
    >
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-10 lg:gap-14">
        {/* The headline beside a sample board, the way tiles are shown in a shop. */}
        <section className="grid items-center gap-10 pt-6 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pt-10">
          <div className="max-w-xl">
            <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.045em] text-balance sm:text-5xl lg:text-6xl">
              Every tile in your shop, counted to the square metre.
            </h1>
            <p className="mt-5 max-w-[34rem] text-base leading-relaxed text-muted-foreground sm:text-lg">
              Kiln keeps stock, sales and credit for ceramic tile shops in one
              place. Your counter staff use it on the web, your sellers use it
              on their phones, and the numbers always agree.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button asChild size="lg" className="h-11 px-6">
                <Link href="/signup">Request access</Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="h-11 px-5">
                <Link href="/login">Sign in to your shop</Link>
              </Button>
            </div>
          </div>
          <TileBoard className="mx-auto w-full max-w-[26rem]" />
        </section>

        <section className="rounded-2xl bg-tray p-3 sm:p-4">
          <h2 className={`${H2} px-1 pt-1`}>How a tile shop runs on Kiln</h2>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2 sm:gap-3 xl:grid-cols-4">
            {workflows.map((w) => (
              <li key={w.title} className="rounded-xl bg-card p-4 shadow-soft">
                <span className={`flex size-8.5 items-center justify-center rounded-lg bg-popover shadow-soft ${w.color}`}>
                  <w.icon className="size-4.25" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <h3 className="mt-3 text-sm font-semibold">{w.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{w.body}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* What makes it right for shops in Ethiopia */}
        <section>
          <h2 className={H2}>Made for how tile shops work in Ethiopia</h2>
          <ul className="mt-4 grid gap-x-8 gap-y-5 rounded-2xl bg-card p-5 shadow-soft sm:grid-cols-2">
            {localFit.map((f) => (
              <li key={f.title} className="flex gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[9px] bg-primary/10 text-primary">
                  <f.icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold">{f.title}</h3>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col items-start gap-5 rounded-2xl bg-card p-5 shadow-soft md:flex-row md:items-center md:justify-between">
          <div className="max-w-xl">
            <h2 className={H2}>Bring your shop onto Kiln</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              Send a request with your name and shop, and we&apos;ll set up
              your catalog and accounts with you.
            </p>
          </div>
          <Button asChild size="lg" className="h-11 shrink-0 px-6">
            <Link href="/signup">Request access</Link>
          </Button>
        </section>

        <footer className="mt-auto pb-1 text-sm text-muted-foreground">
          © {new Date().getFullYear()} Kiln
        </footer>
      </div>
    </PublicFrame>
  );
}
