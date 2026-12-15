// Legacy registration endpoint intentionally retired. Existing accounts and
// legacy invitation codes remain supported by the verified account join flow.
// Keeping this endpoint as an explicit 403 prevents old clients from bypassing
// email verification and avoids retaining a privileged account-creation path.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Cache-Control": "no-store",
};
Deno.serve((request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return Response.json({code:"method"},{status:405,headers});
  return Response.json({code:"verified_signup_required"},{status:403,headers});
});
