import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireReviewer } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";

const approveOrderSchema = z.object({
  overrides: z
    .array(
      z.object({
        orderItemId: z.string().min(1, "Invalid override"),
        priceAtSale: z.number().positive("Price at sale must be greater than 0").optional(),
        quantity: z.number().positive("Quantity must be greater than 0").optional(),
      }),
    )
    .optional()
    .default([]),
  // false: checked, but the goods are still in the shop.
  goodsLeft: z.boolean().optional().default(true),
  // An admin confirmed checking an order they wrote themselves.
  ownOrder: z.boolean().optional().default(false),
  reason: z.string().trim().optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireReviewer(request);
    if (!admin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;

    const parsed = await parseBody(request, approveOrderSchema);
    if ("response" in parsed) return parsed.response;
    const { overrides, goodsLeft, ownOrder, reason } = parsed.data;

    const supabase = await createServiceClient();

    const { data: before } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("id", id)
      .single();

    if (before?.goods_left_at && overrides.length > 0 && !reason) {
      return NextResponse.json({ error: "Write a short reason for the correction" }, { status: 400 });
    }

    const { data: sales, error } = await supabase.rpc("approve_order", {
      p_order_id: id,
      p_admin_id: admin.id,
      p_overrides: overrides.length > 0 ? overrides : null,
      p_goods_left: goodsLeft,
      p_allow_own: ownOrder,
    });

    if (error) {
      if (error.code === "KL007") {
        return NextResponse.json(
          { error: "Someone else has to check your own order.", code: "own_order" },
          { status: 403 },
        );
      }
      if (error.code === "KL006") {
        return NextResponse.json(
          { error: "Some of these goods already came back, so the quantity can't be lower than that" },
          { status: 400 },
        );
      }
      if (error.code === "KL002") {
        return NextResponse.json(
          { error: "This order was already reviewed. Refresh to see its status." },
          { status: 409 },
        );
      }
      console.error("approve_order RPC failed:", error);
      return NextResponse.json(
        { error: "Couldn't check this order. Please try again." },
        { status: 400 },
      );
    }

    const overrideMap = new Map(overrides.map((o) => [o.orderItemId, o]));

    await logAudit({
      actor: admin,
      action: "order.approve",
      targetTable: "orders",
      targetId: id,
      before: before
        ? {
            items: before.order_items.map((i: any) => ({
              ceramicId: i.ceramic_id,
              quantity: i.quantity,
              priceAtSale: i.price_at_sale,
            })),
          }
        : null,
      after: {
        ...(ownOrder && before?.seller_id === admin.id ? { ownOrder: true } : {}),
        ...(reason ? { reason } : {}),
        goodsLeft: goodsLeft || !!before?.goods_left_at,
        saleIds: (sales || []).map((s: any) => s.sale_id),
        items: before
          ? before.order_items.map((i: any) => {
              const override = overrideMap.get(i.id);
              return {
                ceramicId: i.ceramic_id,
                quantity: override?.quantity ?? i.quantity,
                priceAtSale: override?.priceAtSale ?? i.price_at_sale,
              };
            })
          : [],
      },
    });

    return NextResponse.json({ status: "approved", saleIds: (sales || []).map((s: any) => s.sale_id) });
  } catch (error: any) {
    console.error("POST Approve Order Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
