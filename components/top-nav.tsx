"use client";

import Image from "next/image";
import Link from "next/link";
import { Store } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { LocaleSelector } from "@/components/locale-selector";
import { NotificationsBell } from "@/components/notifications-bell";
import { UserMenu } from "@/components/user-menu";
import { useUser } from "@/components/user-provider";

const ROUND = "size-11 rounded-full bg-pill shadow-soft hover:bg-card md:size-9";

/** Top bar: brand and the signed-in role on the left, quick actions on the right. */
export function TopNav() {
  const user = useUser();

  return (
    <header className="z-10 flex h-14 shrink-0 items-center gap-2.5 px-3 md:gap-3 md:px-3.5">
      <SidebarTrigger className={`${ROUND} md:hidden`} />
      <Link
        href="/dashboard"
        aria-label="Kiln"
        className="shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Image src="/logo-192.png" alt="" width={32} height={32} className="rounded-lg" />
      </Link>
      <span aria-hidden="true" className="hidden text-lg font-light text-muted-foreground/60 md:block">
        /
      </span>
      <div className="hidden h-9 items-center gap-2.5 rounded-full bg-pill px-3.5 text-sm font-medium shadow-soft md:flex">
        <Store className="size-4.25" strokeWidth={1.8} aria-hidden="true" />
        Kiln
        {user?.role && (
          <span className="rounded-[5px] bg-foreground/10 px-1.5 text-xs font-medium text-muted-foreground capitalize">
            {user.role}
          </span>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2 md:gap-2.5">
        <ThemeToggle className={ROUND} />
        <LocaleSelector className={ROUND} />
        <NotificationsBell className={ROUND} />
        <div className="hidden md:block">
          <UserMenu variant="pill" />
        </div>
      </div>
    </header>
  );
}
