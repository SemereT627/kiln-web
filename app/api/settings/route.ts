import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireAdmin, requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";

const settingsSchema = z.object({
  lowPricePercent: z.number().min(0).max(100),
});

const read = async () => {
  const supabase = await createServiceClient();
  const { data, error } = await supabase
    .from("settings")
    .select("value")
    .eq("id", "low_price_percent")
    .maybeSingle();
  if (error) throw error;
  return { lowPricePercent: Number(data?.value ?? 5) };
};

export async function GET(request: Request) {
  const user = await requireUser(request);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await read());
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const admin = await requireAdmin(request);
  if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = await parseBody(request, settingsSchema);
  if ("response" in parsed) return parsed.response;
  try {
    const before = await read();
    const supabase = await createServiceClient();
    const { error } = await supabase.from("settings").upsert({
      id: "low_price_percent",
      value: parsed.data.lowPricePercent,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    await logAudit({
      actor: admin,
      action: "settings.update",
      targetTable: "settings",
      targetId: "low_price_percent",
      before,
      after: parsed.data,
    });
    return NextResponse.json(parsed.data);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
