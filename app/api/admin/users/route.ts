import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { parseBody } from "@/lib/validate";
import { z } from "zod";

const createUserSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  fullName: z.string().trim().nullable().optional(),
  role: z.enum(["admin", "manager", "seller", "viewer"]),
});

const updateUserSchema = z.union([
  z.object({
    userId: z.string().min(1, "userId is required"),
    role: z.enum(["admin", "manager", "seller", "viewer"]),
  }),
  z.object({ userId: z.string().min(1, "userId is required"), active: z.boolean() }),
]);

export async function GET(request: Request) {
  const admin = await requireAdmin(request);
  if (!admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const serviceSupabase = await createServiceClient();

  // Fetch all profiles plus email from auth.users via admin API
  const { data: profiles, error: profileError } = await serviceSupabase
    .from("user_profiles")
    .select("id, full_name, role, created_at, deactivated_at")
    .order("created_at", { ascending: false });

  if (profileError) {
    return NextResponse.json({ error: profileError.message }, { status: 500 });
  }

  // Get emails via admin listUsers
  const { data: { users }, error: authError } = await serviceSupabase.auth.admin.listUsers({
    perPage: 1000,
  });
  if (authError) {
    return NextResponse.json({ error: authError.message }, { status: 500 });
  }

  const emailMap = new Map(users.map((u) => [u.id, u.email]));

  const result = (profiles ?? []).map((p) => ({
    ...p,
    email: emailMap.get(p.id) ?? null,
  }));

  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const admin = await requireAdmin(request);
  if (!admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = await parseBody(request, createUserSchema);
  if ("response" in parsed) return parsed.response;
  const { email, password, fullName, role } = parsed.data;

  const serviceSupabase = await createServiceClient();

  const { data, error } = await serviceSupabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName || null },
  });

  if (error || !data.user) {
    return NextResponse.json(
      { error: error?.message || "Failed to create user" },
      { status: 500 },
    );
  }

  if (role !== "viewer") {
    const { error: roleError } = await serviceSupabase
      .from("user_profiles")
      .update({ role })
      .eq("id", data.user.id);

    if (roleError) {
      return NextResponse.json({ error: roleError.message }, { status: 500 });
    }
  }

  await logAudit({
    actor: admin,
    action: "user.create",
    targetTable: "user_profiles",
    targetId: data.user.id,
    after: { email, fullName: fullName || null, role },
  });

  return NextResponse.json({ success: true, id: data.user.id });
}

export async function PATCH(request: Request) {
  const admin = await requireAdmin(request);
  if (!admin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = await parseBody(request, updateUserSchema);
  if ("response" in parsed) return parsed.response;
  const { userId } = parsed.data;

  // The UI hides the control for your own row, but that's not a substitute
  // for enforcing it server-side. Without this, a sole admin could lock
  // themselves out of the only page that can fix it.
  if (userId === admin.id) {
    return NextResponse.json(
      { error: "You can't change your own role or access" },
      { status: 400 },
    );
  }

  const serviceSupabase = await createServiceClient();

  if ("active" in parsed.data) {
    const { active } = parsed.data;
    // The profile decides access and takes effect on the next request; the
    // ban also stops the session from being renewed.
    const { error } = await serviceSupabase
      .from("user_profiles")
      .update({ deactivated_at: active ? null : new Date().toISOString() })
      .eq("id", userId);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const { error: banError } = await serviceSupabase.auth.admin.updateUserById(userId, {
      ban_duration: active ? "none" : "876000h",
    });
    if (banError) {
      return NextResponse.json({ error: banError.message }, { status: 500 });
    }

    await logAudit({
      actor: admin,
      action: active ? "user.reactivate" : "user.deactivate",
      targetTable: "user_profiles",
      targetId: userId,
      before: { active: !active },
      after: { active },
    });
    return NextResponse.json({ success: true });
  }

  const { role } = parsed.data;

  const { data: before } = await serviceSupabase
    .from("user_profiles")
    .select("role")
    .eq("id", userId)
    .single();

  const { error } = await serviceSupabase
    .from("user_profiles")
    .update({ role })
    .eq("id", userId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await logAudit({
    actor: admin,
    action: "user.role_change",
    targetTable: "user_profiles",
    targetId: userId,
    before: { role: before?.role ?? null },
    after: { role },
  });

  return NextResponse.json({ success: true });
}
