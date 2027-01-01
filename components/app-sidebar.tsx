"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowUpRight, Search } from "lucide-react";
import { Sidebar, SidebarFooter, useSidebar } from "@/components/ui/sidebar";
import { useUser } from "@/components/user-provider";
import { UserMenu } from "@/components/user-menu";
import { cn } from "@/lib/utils";
import { useOrdersRealtime } from "@/hooks/use-orders-realtime";
import { useNavGroups } from "@/hooks/use-nav-groups";

const ITEM =
  "flex h-11 items-center gap-3 rounded-lg px-2.5 text-sm font-medium text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring md:h-8";

/** Product search; "/" focuses it from anywhere outside a text field. */
function NavSearch({ onDone }: { onDone: () => void }) {
  const t = useTranslations("Sidebar");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el.isContentEditable || el.closest("input, textarea, select, [role=dialog]")) return;
      e.preventDefault();
      input.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/inventory?search=${encodeURIComponent(input.current?.value.trim() ?? "")}`);
        onDone();
      }}
      className="mb-2.5 flex h-9 items-center gap-2.5 rounded-[9px] bg-sidebar-accent/80 pr-1.5 pl-2.5 text-sidebar-foreground focus-within:ring-2 focus-within:ring-ring"
    >
      <Search className="size-4 shrink-0" aria-hidden="true" />
      <input
        ref={input}
        aria-label={t("search")}
        placeholder={t("search")}
        className="w-full min-w-0 bg-transparent text-base text-foreground outline-none placeholder:text-sidebar-foreground md:text-sm"
      />
      <kbd className="hidden rounded-md bg-foreground/8 px-2 py-0.5 font-sans text-xs md:block">/</kbd>
    </form>
  );
}

function NavPanel({ onNavigate }: { onNavigate: () => void }) {
  const { groups, isActive, isAdmin, title } = useNavGroups();
  return (
    <>
      <NavSearch onDone={onNavigate} />
      <nav aria-label="Main" className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-px">
        {groups.map((group) => (
          <section key={group.key} className="mb-2">
            <h2 className="px-1 pt-1.5 pb-1 text-[12.5px] font-medium text-sidebar-foreground">
              {group.label}
            </h2>
            {group.items.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    ITEM,
                    active && "bg-sidebar-accent font-semibold text-sidebar-accent-foreground",
                  )}
                >
                  <item.icon className="size-4.25 shrink-0" strokeWidth={1.8} />
                  <span className="min-w-0 truncate">{title(item)}</span>
                  {!!item.badge && (
                    <span className="ml-auto rounded-full bg-ink px-2 text-xs leading-4.75 font-semibold text-ink-foreground">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </section>
        ))}
      </nav>
      {isAdmin && (
        <a
          href="https://vatflow.semere.app"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="VatFlow (opens in a new tab)"
          className={cn(ITEM, "mt-2 shrink-0")}
        >
          {/* VatFlow's own mark, copied from vatflow-web/public/brand */}
          <span className="relative size-4 shrink-0">
            <Image src="/vatflow-weave.png" alt="" fill sizes="16px" className="object-contain" />
          </span>
          VatFlow
          <ArrowUpRight className="ml-auto size-3.5 shrink-0" />
        </a>
      )}
    </>
  );
}

/** Navigation panel: fixed on the left from md up, a slide-in menu on phones. */
export function AppSidebar() {
  const user = useUser();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const { isReviewer, isLoading } = useNavGroups();

  // Session gone (expired or signed out elsewhere): go to sign-in rather than
  // leaving an empty dashboard that says "User".
  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  useOrdersRealtime(isReviewer);

  if (isMobile) {
    return (
      <Sidebar variant="sidebar" collapsible="offcanvas">
        <div className="flex min-h-0 flex-1 flex-col p-3">
          <NavPanel onNavigate={() => setOpenMobile(false)} />
        </div>
        <SidebarFooter className="border-t border-foreground/10 p-3">
          <UserMenu />
        </SidebarFooter>
      </Sidebar>
    );
  }

  return (
    <aside className="hidden w-59 shrink-0 flex-col rounded-2xl border border-sidebar-border bg-(image:--rail) p-2.5 md:flex">
      <NavPanel onNavigate={() => {}} />
    </aside>
  );
}
