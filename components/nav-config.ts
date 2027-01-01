import {
  Building2,
  ChartColumn,
  ClipboardCheck,
  DatabaseBackup,
  Grid2x2,
  House,
  Package,
  Palette,
  ReceiptText,
  ScrollText,
  ShoppingCart,
  Users,
} from "lucide-react";

/**
 * Single source of truth for the dashboard's navigation — the sidebar
 * renders these groups and the active item is resolved
 * against them, so the two can't drift apart.
 */
export type NavItem = {
  /** Key into the Sidebar.items message namespace. */
  titleKey: string;
  href: string;
  icon: React.ElementType;
  badge?: number;
  /** Hidden from managers, sellers and viewers. */
  adminOnly?: boolean;
  /** Hidden from sellers and viewers. */
  reviewerOnly?: boolean;
};

/** Key into the Sidebar.groups message namespace. */
export type NavGroupKey = "shop" | "stock" | "office";

export const NAV_GROUPS: { groupKey: NavGroupKey; items: NavItem[] }[] = [
  {
    groupKey: "shop",
    items: [
      { titleKey: "dashboard", href: "/dashboard", icon: House },
      { titleKey: "orderApprovals", href: "/orders", icon: ClipboardCheck, reviewerOnly: true },
      // Sellers sell by sending an order; New Sale is a direct sale.
      { titleKey: "newSale", href: "/sales", icon: ShoppingCart, adminOnly: true },
      { titleKey: "salesLog", href: "/sales/log", icon: ReceiptText },
      { titleKey: "analytics", href: "/analytics", icon: ChartColumn, adminOnly: true },
    ],
  },
  {
    groupKey: "stock",
    items: [
      { titleKey: "inventory", href: "/inventory", icon: Package },
      { titleKey: "ceramicTypes", href: "/ceramic-types", icon: Grid2x2 },
      { titleKey: "brands", href: "/brands", icon: Building2 },
      { titleKey: "finishes", href: "/finishes", icon: Palette },
    ],
  },
  {
    groupKey: "office",
    items: [
      { titleKey: "users", href: "/admin/users", icon: Users, adminOnly: true },
      { titleKey: "auditLogs", href: "/admin/audit-logs", icon: ScrollText, adminOnly: true },
      { titleKey: "backups", href: "/admin/backups", icon: DatabaseBackup, adminOnly: true },
    ],
  },
];

/** Group + item for a locale-less pathname, or null if it isn't a nav page. */
export function findNavTrail(path: string) {
  // Detail pages (e.g. /inventory/[id]) belong to their parent nav item; the
  // longest match wins, so /sales/log/[date] isn't taken for /sales.
  return (
    NAV_GROUPS.flatMap((group) => group.items.map((item) => ({ groupKey: group.groupKey, item })))
      .filter(({ item }) => path === item.href || path.startsWith(`${item.href}/`))
      .sort((a, b) => b.item.href.length - a.item.href.length)[0] ?? null
  );
}
