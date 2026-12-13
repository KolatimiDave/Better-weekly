import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import webPush from "npm:web-push@3.6.7";

const app = "https://better-weekly.vercel.app";
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Job = {
  id: string; channel: "email" | "push"; subscription: webPush.PushSubscription;
  email: string; title: string; body: string; destination: string;
};

async function deliver(job: Job, config: Record<string, string>) {
  const destination = /^[a-z0-9/:-]+$/.test(job.destination) ? "#" + job.destination : "#inbox";
  try {
    if (job.channel === "push") {
      if (!job.subscription) return "invalid_device";
      await webPush.sendNotification(job.subscription, JSON.stringify({
        title: job.title, body: job.body, destination, tag: job.id,
      }), { TTL: 3600, timeout: 10000, vapidDetails: {
        subject: app, publicKey: config.vapid_public, privateKey: config.vapid_private,
      } });
      return "sent";
    }
    if (!config.email_key || !config.email_from) return "permanent_failure";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + config.email_key, "Content-Type": "application/json",
        "Idempotency-Key": job.id },
      body: JSON.stringify({ from: config.email_from, to: [job.email], subject: job.title,
        text: job.body + "\n\n" + app + "/" + destination }),
      signal: AbortSignal.timeout(10000),
    });
    return response.ok ? "sent" : response.status < 500 && response.status !== 429 ? "permanent_failure" : "retry";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    return status === 404 || status === 410 ? "invalid_device" : "retry";
  }
}

Deno.serve(async request => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const { data: config, error } = await admin.rpc("reminder_delivery_config");
  if (error || !config?.runner || request.headers.get("Authorization") !== "Bearer " + config.runner) {
    return new Response(null, { status: 403 });
  }
  const { data: jobs, error: claimed } = await admin.rpc("claim_delivery_jobs");
  if (claimed) return new Response(null, { status: 503 });
  await Promise.all((jobs as Job[]).map(async job => {
    const result = await deliver(job, config);
    await admin.rpc("finish_delivery", { job: job.id, result });
  }));
  return new Response(null, { status: 204 });
});
