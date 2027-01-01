import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireSeller } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";
import { fetchRows } from "@/lib/fetch-rows";
import { sanitizeSearchTerm } from "@/lib/postgrest";

const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        ceramicId: z.guid("ceramicId is required"),
        quantity: z.number().positive("quantity must be greater than 0"),
        agreedPrice: z.number().positive("Price must be greater than 0").nullish(),
      }),
    )
    .min(1, "Order must have at least one item"),
  paymentMethod: z.enum(["cash", "bank_transfer", "credit"]),
  bankAccount: z.string().trim().nullable().optional(),
  notes: z.string().nullable().optional(),
  clientId: z.guid().nullable().optional(),
  // When the goods left. Missing: they are still in the shop.
  goodsLeftAt: z.iso.datetime({ offset: true }).nullish(),
});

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

  const total = items.reduce(
    (sum: number, item: any) => sum + item.quantity * item.priceAtSale,
    0,
  );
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
    pendingReturnRequestCount: (order.return_requests || []).filter(
      (rr: any) => rr.status === "pending",
    ).length,
  };
}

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
  return_requests(id, status)
`;

export async function GET(request: Request) {
  try {
    const user = await requireSeller(request);
    if (!user) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const paymentMethod = searchParams.get("paymentMethod");
    const paymentStatus = searchParams.get("paymentStatus");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    // "has_returns" | "return_requested" — narrows to orders with a recorded
    // return / a still-pending return request, so admins can find them
    // without paging through every approved order.
    const returnsFilter = searchParams.get("returns");
    // "waiting" | "left"
    const goods = searchParams.get("goods");
    const search = sanitizeSearchTerm(searchParams.get("search") || "");
    const oldestFirst = searchParams.get("sort") === "oldest";
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "20");
    const mineOnly = searchParams.get("mine") === "1";

    const supabase = await createServiceClient();
    const seesAll = user.role === "admin" || user.role === "manager";

    // !inner embeds under their own alias act as an EXISTS filter on the
    // parent row without touching the full embeds formatOrder reads.
    let select = ORDER_SELECT;
    if (returnsFilter === "has_returns") {
      select += ", returns_filter:returns!inner(id)";
    } else if (returnsFilter === "return_requested") {
      select += ", return_requests_filter:return_requests!inner(status)";
    }

    let query = supabase
      .from("orders")
      .select(select, { count: "exact" });

    if (returnsFilter === "return_requested") {
      query = query.eq("return_requests_filter.status", "pending");
    }

    if (status) {
      query = query.eq("status", status);
    }
    if (paymentMethod) {
      query = query.eq("payment_method", paymentMethod);
    }
    if (paymentStatus) {
      query = query.eq("payment_status", paymentStatus);
    }
    if (goods === "left") query = query.not("goods_left_at", "is", null);
    if (goods === "waiting") query = query.is("goods_left_at", null).neq("status", "rejected");
    // search_text() in the database: seller, notes, product names and codes.
    if (search) query = query.ilike("search_text", `%${search}%`);
    // Addis Ababa days, as in /api/sales.
    if (dateFrom) {
      query = query.gte("created_at", `${dateFrom}T00:00:00.000+03:00`);
    }
    if (dateTo) {
      query = query.lte("created_at", `${dateTo}T23:59:59.999+03:00`);
    }
    if (mineOnly || !seesAll) {
      query = query.eq("seller_id", user.id);
    }

    const { rows: data, count } = await fetchRows<any>(
      query.order(oldestFirst && goods === "left" ? "goods_left_at" : "created_at", { ascending: oldestFirst }).order("id"),
      page,
      limit,
    );

    return NextResponse.json({
      data: data.map(formatOrder),
      total: count,
      page: limit === -1 ? 1 : page,
      limit: limit === -1 ? count : limit,
    });
  } catch (error: any) {
    console.error("GET Orders Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const seller = await requireSeller(request);
    if (!seller) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const parsed = await parseBody(request, createOrderSchema);
    if ("response" in parsed) return parsed.response;
    const { paymentMethod, clientId } = parsed.data;
    const { items } = parsed.data;
    const bankAccount = parsed.data.bankAccount ?? null;
    const notes = parsed.data.notes ?? null;

    if (paymentMethod === "bank_transfer" && !bankAccount) {
      return NextResponse.json(
        { error: "Bank account is required for bank transfers" },
        { status: 400 },
      );
    }

    const supabase = await createServiceClient();

    const { data: order, error } = await supabase
      .rpc("create_order", {
        p_seller_id: seller.id,
        p_payment_method: paymentMethod,
        p_bank_account: bankAccount,
        p_notes: notes,
        p_client_id: clientId ?? null,
        p_items: items,
        p_goods_left_at: parsed.data.goodsLeftAt ?? null,
      })
      .single<{ order_id: string; created: boolean }>();
    if (error?.code === "KL001") {
      return NextResponse.json(
        { error: "A product in this order was not found or has no price" },
        { status: 400 },
      );
    }
    if (error?.code === "KL003") {
      return NextResponse.json({ error: "Couldn't save this order" }, { status: 409 });
    }
    if (error) throw error;
    if (!order.created) return NextResponse.json({ id: order.order_id });

    await logAudit({
      actor: seller,
      action: "order.create",
      targetTable: "orders",
      targetId: order.order_id,
      after: {
        paymentMethod,
        bankAccount: paymentMethod === "bank_transfer" ? bankAccount : null,
        items: items.map((i) => ({
          ceramicId: i.ceramicId,
          quantity: i.quantity,
          agreedPrice: i.agreedPrice ?? null,
        })),
        goodsLeftAt: parsed.data.goodsLeftAt ?? null,
      },
    });

    return NextResponse.json(
      { id: order.order_id, status: "pending" },
      { status: 201 },
    );
  } catch (error: any) {
    console.error("POST Order Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
