import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireSeller } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";

const leftSchema = z.object({
  // Missing: they left just now.
  leftAt: z.iso.datetime({ offset: true }).nullish(),
});

/** The goods of a waiting order left the shop. Sellers can say so for their own orders. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireSeller(request);
    if (!user) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const parsed = await parseBody(request, leftSchema);
    if ("response" in parsed) return parsed.response;

    const supabase = await createServiceClient();
    const { data: order } = await supabase
      .from("orders")
      .select("seller_id")
      .eq("id", id)
      .maybeSingle();
    if (!order || (user.role === "seller" && order.seller_id !== user.id)) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    const { error } = await supabase.rpc("mark_goods_left", {
      p_order_id: id,
      p_left_at: parsed.data.leftAt ?? null,
    });
    if (error?.code === "KL002" || error?.code === "KL005") {
      return NextResponse.json(
        { error: "This order changed meanwhile. Refresh to see it." },
        { status: 409 },
      );
    }
    if (error) throw error;

    await logAudit({
      actor: user,
      action: "order.goods_left",
      targetTable: "orders",
      targetId: id,
      after: { leftAt: parsed.data.leftAt ?? null },
    });

    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("POST Goods Left Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
