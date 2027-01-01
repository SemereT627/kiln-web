import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireReviewer, requireSeller } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";

const updateOrderSchema = z.object({
  paymentMethod: z.enum(["cash", "bank_transfer", "credit"]).optional(),
  bankAccount: z.string().trim().nullable().optional(),
  notes: z.string().nullable().optional(),
  items: z
    .array(
      z.object({
        id: z.guid(),
        quantity: z.number().positive("quantity must be greater than 0").optional(),
        priceAtSale: z.number().positive("Price must be greater than 0").optional(),
      }),
    )
    .optional(),
  // Needed to change items once the goods left or the order was checked.
  reason: z.string().trim().optional(),
});

const ORDER_SELECT = `
  *,
  seller:user_profiles!orders_seller_id_fkey(full_name),
  order_items(
    *,
    ceramic:ceramics(
      product_code,
      name,
      ceramic_type:ceramic_types(measurement_unit)
    ),
    return_items(quantity)
  ),
  returns(
    id,
    notes,
    created_at,
    created_by:user_profiles!returns_created_by_fkey(full_name),
    return_items(id, order_item_id, quantity)
  ),
  return_requests(
    id,
    status,
    notes,
    rejection_reason,
    created_at,
    reviewed_at,
    seller:user_profiles!return_requests_seller_id_fkey(full_name),
    reviewed_by:user_profiles!return_requests_reviewed_by_fkey(full_name),
    return_request_items(id, order_item_id, quantity)
  )
`;

function formatOrder(order: any) {
  const items = (order.order_items || []).map((item: any) => {
    const returnedQuantity = (item.return_items || []).reduce(
      (sum: number, ri: any) => sum + Number(ri.quantity),
      0,
    );
    return {
      id: item.id,
      ceramicId: item.ceramic_id,
      productName: item.ceramic?.name,
      productCode: item.ceramic?.product_code,
      quantity: item.quantity,
      priceAtSale: item.price_at_sale,
      catalogPrice: item.catalog_price,
      measurementUnit: item.ceramic?.ceramic_type?.measurement_unit || "m²",
      saleId: item.sale_id,
      returnedQuantity,
    };
  });

  const total = items.reduce((sum: number, item: any) => sum + item.quantity * item.priceAtSale, 0);
  const returnedTotal = items.reduce(
    (sum: number, item: any) => sum + item.returnedQuantity * item.priceAtSale,
    0,
  );

  return {
    id: order.id,
    clientId: order.client_id,
    status: order.status,
    goodsLeftAt: order.goods_left_at,
    paymentMethod: order.payment_method,
    bankAccount: order.bank_account,
    paymentStatus: order.payment_status,
    paidBy: order.paid_by,
    paidAt: order.paid_at,
    notes: order.notes,
    sellerId: order.seller_id,
    sellerName: order.seller?.full_name ?? null,
    reviewedBy: order.reviewed_by,
    reviewedAt: order.reviewed_at,
    rejectionReason: order.rejection_reason,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    items,
    total,
    returnedTotal,
    outstandingTotal: total - returnedTotal,
    hasReturns: returnedTotal > 0,
    returns: (order.returns || []).map((r: any) => ({
      id: r.id,
      notes: r.notes,
      createdAt: r.created_at,
      createdByName: r.created_by?.full_name ?? null,
      items: (r.return_items || []).map((ri: any) => ({
        id: ri.id,
        orderItemId: ri.order_item_id,
        quantity: ri.quantity,
      })),
    })),
    returnRequests: (order.return_requests || []).map((rr: any) => ({
      id: rr.id,
      status: rr.status,
      notes: rr.notes,
      rejectionReason: rr.rejection_reason,
      createdAt: rr.created_at,
      reviewedAt: rr.reviewed_at,
      sellerName: rr.seller?.full_name ?? null,
      reviewedByName: rr.reviewed_by?.full_name ?? null,
      items: (rr.return_request_items || []).map((ri: any) => ({
        id: ri.id,
        orderItemId: ri.order_item_id,
        quantity: ri.quantity,
      })),
    })),
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireSeller(request);
    if (!user) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const supabase = await createServiceClient();
    const seesAll = user.role === "admin" || user.role === "manager";

    let query = supabase.from("orders").select(ORDER_SELECT).eq("id", id);
    if (!seesAll) {
      query = query.eq("seller_id", user.id);
    }
    const { data, error } = await query.single();

    if (error) {
      // Ownership-filtered miss and genuine not-found both look like a
      // missing row — don't distinguish, or a seller could probe order IDs.
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    return NextResponse.json(formatOrder(data));
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireReviewer(request);
    if (!admin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;

    const parsed = await parseBody(request, updateOrderSchema);
    if ("response" in parsed) return parsed.response;
    const body = parsed.data;

    const supabase = await createServiceClient();

    const { data: before, error: beforeError } = await supabase
      .from("orders")
      .select(ORDER_SELECT)
      .eq("id", id)
      .single();
    if (beforeError) throw beforeError;

    const { items, reason, ...changes } = body;
    const open = before.status === "pending";
    if (!open && Object.keys(changes).length > 0) {
      return NextResponse.json({ error: "Only unchecked orders can be edited" }, { status: 400 });
    }
    if (items?.length && (before.goods_left_at || !open)) {
      if (!reason) {
        return NextResponse.json({ error: "Write a short reason for the correction" }, { status: 400 });
      }
      if (admin.role !== "admin" && before.seller_id === admin.id) {
        return NextResponse.json({ error: "Someone else has to correct your own order" }, { status: 403 });
      }
    }

    const { error } = open
      ? await supabase.rpc("update_order", { p_order_id: id, p_changes: changes, p_items: items ?? null })
      : await supabase.rpc("correct_order", { p_order_id: id, p_items: items ?? [] });
    // Someone else can approve or reject it between the check above and here.
    if (error?.code === "KL002") {
      return NextResponse.json({ error: "This order changed meanwhile. Refresh to see it." }, { status: 400 });
    }
    if (error?.code === "KL004") {
      return NextResponse.json({ error: "Order item not found" }, { status: 400 });
    }
    if (error?.code === "KL006") {
      return NextResponse.json(
        { error: "Some of these goods already came back, so the quantity can't be lower than that" },
        { status: 400 },
      );
    }
    if (error) throw error;

    const { data: after, error: afterError } = await supabase
      .from("orders")
      .select(ORDER_SELECT)
      .eq("id", id)
      .single();
    if (afterError) throw afterError;

    await logAudit({
      actor: admin,
      action: reason ? "order.correct" : "order.update",
      targetTable: "orders",
      targetId: id,
      before: formatOrder(before),
      after: reason ? { ...formatOrder(after), reason } : formatOrder(after),
    });

    return NextResponse.json(formatOrder(after));
  } catch (error: any) {
    console.error("PATCH Order Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
