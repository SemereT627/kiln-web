import Image from "next/image";
import Link from "next/link";
import { Store } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";

/** The dashboard's frame for signed-out pages: top bar over one light work area. */
export function PublicFrame({
  action,
  children,
}: {
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-svh w-full flex-col bg-(image:--frame)">
      <header className="flex h-14 shrink-0 items-center px-3 md:px-3.5">
        <Link
          href="/"
          aria-label="Kiln home"
          className="flex items-center gap-2.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring md:gap-3"
        >
          <Image src="/logo-192.png" alt="" width={32} height={32} className="rounded-lg" />
          <span aria-hidden="true" className="text-lg font-light text-muted-foreground/60">
            /
          </span>
          <span className="flex h-9 items-center gap-2.5 rounded-full bg-pill px-3.5 text-sm font-medium shadow-soft">
            <Store className="size-4.25" strokeWidth={1.8} aria-hidden="true" />
            Kiln
          </span>
        </Link>
        <div className="ml-auto flex items-center gap-2 md:gap-2.5">
          <ThemeToggle className="size-11 rounded-full bg-pill shadow-soft hover:bg-card md:size-9" />
          {action}
        </div>
      </header>
      <div className="flex flex-1 md:px-2.5 md:pb-2.5">
        <main className="flex min-w-0 flex-1 flex-col rounded-t-2xl border border-sidebar-border bg-background p-4 md:rounded-2xl md:p-4.5">
          {children}
        </main>
      </div>
    </div>
  );
}
