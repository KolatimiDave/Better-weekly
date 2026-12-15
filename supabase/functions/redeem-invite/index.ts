import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Cache-Control": "no-store",
};
const error = (code: string, status: number) => Response.json({ code }, { status, headers });

async function hashCode(code: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return error("method", 405);
  // Disable old pre-approved auto-confirm registration when native verified public signup is enabled.
  if (Deno.env.get("ACCOUNTABILITY_PUBLIC_SIGNUP")==="true") return error("verified_signup_required", 403);

  let input: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 2048) return error("invalid_input", 400);
    input = JSON.parse(text);
    if (!input || typeof input !== "object") return error("invalid_input", 400);
  } catch {
    return error("invalid_input", 400);
  }

  const { code, email, password, name } = input;
  const normalizedCode = typeof code === "string" ? code.trim().toUpperCase() : "";
  const shortCode = /^[A-Z]{2}-[0-9]{4}$/.test(normalizedCode);
  const legacyCode = /^[A-F0-9]{48}$/.test(normalizedCode);
  if ((!shortCode && !legacyCode) ||
      typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof password !== "string" || password.length < 12 || new TextEncoder().encode(password).length > 72 ||
      typeof name !== "string" || !name.trim() || name.trim().length > 60) {
    return error("invalid_input", 400);
  }

  const normalizedEmail = email.trim().toLowerCase();
  const codeHash = await hashCode(shortCode ? normalizedEmail + ":" + normalizedCode : normalizedCode.toLowerCase());
  const { data: inviteId, error: lookupError } = await admin.rpc("check_workspace_invite", {
    candidate_email: normalizedEmail, candidate_hash: codeHash,
  });
  if (lookupError) return error("service_unavailable", 503);
  if (!inviteId) return error("invalid_invite", 400);

  const { error: createError } = await admin.auth.admin.createUser({
    email: normalizedEmail,
    password,
    email_confirm: true,
    user_metadata: { display_name: name.trim() },
    app_metadata: { better_weekly_invite_id: inviteId, better_weekly_display_name: name.trim() },
  });
  if (createError) {
    if (["email_exists", "user_already_exists"].includes(createError.code ?? "")) {
      return error("account_exists", 409);
    }
    return error("signup_unavailable", 409);
  }
  const { data: redeemed } = await admin.from("workspace_invites").select("id")
    .eq("id", inviteId).not("redeemed_at", "is", null).maybeSingle();
  if (!redeemed) return error("signup_unavailable", 503);
  return Response.json({ created: true }, { status: 201, headers });
});
