import { useQuery } from "@tanstack/react-query";

export function useLowPricePercent() {
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await fetch("/api/settings");
      if (!res.ok) throw new Error("Failed to fetch settings");
      return res.json() as Promise<{ lowPricePercent: number }>;
    },
    staleTime: 5 * 60_000,
  });
  return data?.lowPricePercent ?? 5;
}
