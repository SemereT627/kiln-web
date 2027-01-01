"use client";

import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useUser, useUserLoading } from "@/components/user-provider";
import { type NavItem, type NavGroupKey, NAV_GROUPS, findNavTrail } from "@/components/nav-config";
import { accessRequestsKey, type AccessRequest } from "@/components/access-requests-panel";

export interface NavGroupData {
  key: NavGroupKey;
  label: string;
  items: NavItem[];
}

/**
 * The nav groups the current user may see, with live badge counts, plus the
 * active item.
 */
export function useNavGroups() {
  const tGroups = useTranslations("Sidebar.groups");
  const tItems = useTranslations("Sidebar.items");
  const pathname = usePathname();
  const user = useUser();
  const isLoading = useUserLoading();
  const isAdmin = user?.role === "admin";
  const isReviewer = isAdmin || user?.role === "manager";

  const { data: pendingOrders } = useQuery({
    queryKey: ["orders", "pending", { page: 1 }],
    queryFn: async () => {
      const res = await fetch("/api/orders?status=pending&limit=1");
      if (!res.ok) throw new Error("Failed to fetch pending orders");
      return res.json();
    },
    enabled: isReviewer,
    refetchInterval: 60_000,
  });
  const { data: pendingReturnRequests } = useQuery({
    queryKey: ["return-requests", "pending"],
    queryFn: async () => {
      const res = await fetch("/api/return-requests?status=pending&limit=1");
      if (!res.ok) throw new Error("Failed to fetch pending return requests");
      return res.json();
    },
    enabled: isReviewer,
    refetchInterval: 60_000,
  });
  // Combined "things awaiting your approval" count — return requests are
  // folded into the Orders page itself (not a separate queue), so they
  // share this one badge rather than getting their own.
  const pendingOrderCount =
    (pendingOrders?.total ?? 0) + (pendingReturnRequests?.total ?? 0);

  // Shares its cache entry with the Users page's access-requests panel.
  const { data: pendingAccessRequests } = useQuery<AccessRequest[]>({
    queryKey: accessRequestsKey("pending"),
    queryFn: async () => {
      const res = await fetch("/api/admin/access-requests?status=pending&limit=50");
      if (!res.ok) throw new Error("Failed to fetch access requests");
      return res.json();
    },
    enabled: isAdmin,
    refetchInterval: 60_000,
  });

  const localelessPath = pathname.replace(/^\/[a-z]{2}(?=\/|$)/, "") || "/";
  // Resolved via the nav trail so detail pages (/inventory/[id]) keep their
  // parent item highlighted, without /sales also lighting up on /sales/log.
  const activeHref = findNavTrail(localelessPath)?.item.href;

  const badges: Record<string, number> = {
    "/orders": pendingOrderCount,
    "/admin/users": pendingAccessRequests?.length ?? 0,
  };
  const groups: NavGroupData[] = NAV_GROUPS.map((group) => ({
    key: group.groupKey,
    label: tGroups(group.groupKey),
    items: group.items
      .filter((item) => (isAdmin || !item.adminOnly) && (isReviewer || !item.reviewerOnly))
      .map((item) => ({ ...item, badge: badges[item.href] })),
  })).filter((group) => group.items.length > 0);

  return {
    groups,
    /** What waits for an admin: orders, return requests, access requests. */
    waiting: {
      orders: pendingOrders?.total ?? 0,
      returns: pendingReturnRequests?.total ?? 0,
      people: pendingAccessRequests?.length ?? 0,
    },
    isActive: (href: string) => activeHref === href,
    isAdmin,
    isReviewer,
    isLoading,
    title: (item: NavItem) => tItems(item.titleKey),
  };
}
