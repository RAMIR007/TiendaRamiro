// Public referral resolver and post-checkout attribution.
// Seller commissions remain exclusively in the existing create_order RPC.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Vary": "Origin"
};
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_MS = 30 * DAY_MS;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" }
  });
}
function clean(value: unknown, max = 120): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function decodeB64url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))));
}
async function verifyToken(token: string, secret: string): Promise<Record<string, unknown> | null> {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  const expected = await sign(payload, secret);
  const a = new TextEncoder().encode(signature);
  const b = new TextEncoder().encode(expected);
  if (a.length !== b.length) return null;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a[i] ^ b[i];
  if (mismatch !== 0) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(decodeB64url(payload)));
    return Number(data.exp) > Date.now() ? data : null;
  } catch {
    return null;
  }
}
function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Servicio de referidos no configurado." }, 503);

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: "Solicitud JSON no válida." }, 400); }
  const action = clean(body.action, 32);
  const code = clean(body.code, 32).toUpperCase();
  if (!code || !/^[A-Z0-9_-]{4,32}$/.test(code)) return json({ error: "Código de referencia no válido." }, 400);

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin
    .from("profiles").select("id,role,referral_code").eq("referral_code", code.toLowerCase()).maybeSingle();
  if (profileError) return json({ error: "No se pudo validar el código." }, 503);
  if (!profile || !["admin", "staff", "customer", "pending"].includes(profile.role)) {
    return json({ error: "Este código no pertenece a una cuenta habilitada para compartir." }, 404);
  }

  if (action === "resolve") {
    const issuedAt = Date.now();
    const payload = b64url(new TextEncoder().encode(JSON.stringify({
      sub: profile.id, role: profile.role, code: profile.referral_code,
      iat: issuedAt, exp: issuedAt + TOKEN_TTL_MS
    })));
    return json({ role: profile.role, code: profile.referral_code, token: payload + "." + await sign(payload, serviceRoleKey), expiresAt: issuedAt + TOKEN_TTL_MS });
  }

  if (action !== "attribute-order") return json({ error: "Acción no permitida." }, 400);
  const token = clean(body.token, 4096);
  const claims = await verifyToken(token, serviceRoleKey);
  if (!claims || claims.sub !== profile.id || claims.code !== profile.referral_code || claims.role !== profile.role) {
    return json({ error: "La atribución ha vencido o no es válida." }, 403);
  }

  const orderId = clean(body.orderId, 64);
  const orderCode = clean(body.orderCode, 40);
  const phone = normalizePhone(clean(body.phone, 40));
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !orderCode || phone.length < 8) {
    return json({ error: "No se pudo verificar el pedido para atribuirlo." }, 400);
  }

  if (profile.role === "staff") {
    const { data: sellerOrder, error } = await admin.from("orders")
      .select("id,seller_id,seller_code,order_code,client_phone")
      .eq("id", orderId).maybeSingle();
    if (error) return json({ error: "No se pudo verificar la atribución del vendedor." }, 503);
    if (!sellerOrder || sellerOrder.seller_id !== profile.id || sellerOrder.seller_code !== profile.referral_code
      || sellerOrder.order_code !== orderCode || normalizePhone(sellerOrder.client_phone || "") !== phone) {
      return json({ error: "El pedido no está atribuido a este vendedor." }, 409);
    }
    return json({ attributed: true, kind: "seller", commissionHandledByExistingCheckout: true });
  }

  const { data: order, error: orderError } = await admin.from("orders")
    .select("id,customer_id,seller_id,referrer_id,created_at,order_code,client_phone")
    .eq("id", orderId).maybeSingle();
  if (orderError) return json({ error: "No se pudo verificar el pedido." }, 503);
  if (!order || order.order_code !== orderCode || normalizePhone(order.client_phone || "") !== phone) {
    return json({ error: "No se pudo verificar el pedido." }, 404);
  }
  if (order.customer_id === profile.id) return json({ error: "No puedes atribuirte tu propio pedido." }, 409);
  if (order.seller_id) return json({ attributed: true, kind: "seller", message: "El pedido ya tiene un vendedor responsable." });
  if (order.referrer_id && order.referrer_id !== profile.id) return json({ error: "El pedido ya tiene una referencia registrada." }, 409);
  if (Date.parse(order.created_at) < Number(claims.iat) - 5 * 60 * 1000) {
    return json({ error: "El pedido se creó antes de abrir este enlace de referencia." }, 409);
  }

  const startedAt = new Date(Number(claims.iat)).toISOString();
  const expiresAt = new Date(Number(claims.exp)).toISOString();
  const { data: updated, error: updateError } = await admin.from("orders")
    .update({
      referrer_id: profile.id,
      referrer_role: profile.role,
      referral_code: profile.referral_code,
      referral_started_at: startedAt,
      referral_attributed_at: new Date().toISOString(),
      referral_expires_at: expiresAt
    })
    .eq("id", orderId).is("referrer_id", null).is("seller_id", null).select("id").maybeSingle();
  if (updateError) return json({ error: "No se pudo guardar la referencia del pedido." }, 503);
  if (!updated) {
    const { data: current } = await admin.from("orders").select("referrer_id").eq("id", orderId).maybeSingle();
    if (current?.referrer_id === profile.id) return json({ attributed: true, kind: "referral", idempotent: true });
    return json({ error: "El pedido ya tiene una atribución diferente." }, 409);
  }
  return json({ attributed: true, kind: "referral", role: profile.role });
});
