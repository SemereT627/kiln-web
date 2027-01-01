import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";

const rejectOrderSchema = z.object({
  reason: z.string().trim().min(1, "Rejection reason is required"),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;

    const parsed = await parseBody(request, rejectOrderSchema);
    if ("response" in parsed) return parsed.response;
    const { reason } = parsed.data;

    const supabase = await createServiceClient();

    const { data: before } = await supabase
      .from("orders")
      .select("*")
      .eq("id", id)
      .single();
    if (!before || before.status !== "pending") {
      return NextResponse.json({ error: "Only pending orders can be rejected" }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("orders")
      .update({
        status: "rejected",
        rejection_reason: reason,
        reviewed_by: admin.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", id)
      // Still pending at this moment, not only when it was read above.
      .eq("status", "pending")
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return NextResponse.json(
        { error: "This order was already reviewed. Refresh to see its status." },
        { status: 409 },
      );
    }

    await logAudit({
      actor: admin,
      action: "order.reject",
      targetTable: "orders",
      targetId: id,
      before: { status: before.status },
      after: { status: data.status, reason },
    });

    return NextResponse.json({ status: data.status });
  } catch (error: any) {
    console.error("POST Reject Order Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
