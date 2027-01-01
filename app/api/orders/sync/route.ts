import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireSeller } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { syncOrders } from "@/lib/sync-orders";

/** Receives the orders the phone app saved while offline. */
export async function POST(request: Request) {
  const seller = await requireSeller(request);
  if (!seller) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const supabase = await createServiceClient();

  const results = await syncOrders(
    Array.isArray(body?.orders) ? body.orders : [],
    async (order) =>
      supabase
        .rpc("create_order", {
          p_seller_id: seller.id,
          p_payment_method: order.paymentMethod,
          p_bank_account: order.bankAccount ?? null,
          p_notes: order.notes ?? null,
          p_client_id: order.clientId,
          p_items: order.items,
          p_goods_left_at: order.goodsLeftAt ?? null,
        })
        .single<{ order_id: string; created: boolean }>(),
    (order, id) =>
      logAudit({
        actor: seller,
        action: "order.create",
        targetTable: "orders",
        targetId: id,
        after: {
          paymentMethod: order.paymentMethod,
          bankAccount: order.paymentMethod === "bank_transfer" ? order.bankAccount : null,
          items: order.items,
          goodsLeftAt: order.goodsLeftAt ?? null,
        },
      }),
  );

  return NextResponse.json({ results });
}
