import { z } from "zod";

const syncOrderSchema = z
  .object({
    clientId: z.guid(),
    items: z
      .array(
        z.object({
          ceramicId: z.guid(),
          quantity: z.number().positive(),
          agreedPrice: z.number().positive().nullish(),
        }),
      )
      .min(1),
    paymentMethod: z.enum(["cash", "bank_transfer", "credit"]),
    bankAccount: z.string().nullish(),
    notes: z.string().nullish(),
    goodsLeftAt: z.iso.datetime({ offset: true }).nullish(),
  })
  .refine((o) => o.paymentMethod !== "bank_transfer" || !!o.bankAccount?.trim());

export type SyncOrder = z.infer<typeof syncOrderSchema>;

export type SyncResult =
  | { clientId: string; status: "synced"; id: string }
  | { clientId: string; status: "rejected"; reason: string };

type SaveResult = {
  data: { order_id: string; created: boolean } | null;
  error: { code?: string; message: string } | null;
};

/** Errors that will not go away by trying again. */
const FINAL_ERRORS: Record<string, string> = {
  KL001: "invalid_ceramic",
  KL003: "invalid_payload",
};

/**
 * Saves each order on its own, so one bad order does not hold back the rest.
 *
 * "rejected" is final: the seller has to fix the order. When the problem is
 * ours (database busy or unreachable) the order is left out of the results,
 * and the phone keeps it and sends it again.
 */
export async function syncOrders(
  orders: unknown[],
  save: (order: SyncOrder) => Promise<SaveResult>,
  onCreated: (order: SyncOrder, id: string) => Promise<unknown>,
): Promise<SyncResult[]> {
  const results: SyncResult[] = [];

  for (const raw of orders) {
    const parsed = syncOrderSchema.safeParse(raw);
    if (!parsed.success) {
      const clientId = (raw as { clientId?: unknown } | null)?.clientId;
      results.push({
        clientId: typeof clientId === "string" ? clientId : "unknown",
        status: "rejected",
        reason: "invalid_payload",
      });
      continue;
    }

    const order = parsed.data;
    try {
      const { data, error } = await save(order);
      if (data && !error) {
        results.push({ clientId: order.clientId, status: "synced", id: data.order_id });
        if (data.created) await onCreated(order, data.order_id);
        continue;
      }
      const reason = FINAL_ERRORS[error?.code ?? ""];
      if (reason) {
        results.push({ clientId: order.clientId, status: "rejected", reason });
        continue;
      }
      console.error("orders/sync: will be retried", order.clientId, error);
    } catch (error) {
      console.error("orders/sync: will be retried", order.clientId, error);
    }
  }

  return results;
}
