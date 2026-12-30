// Supabase Edge Function: administración de usuarios desde el panel RamiroX Market.
// Requiere los secretos gestionados automáticamente por Supabase Edge Functions:
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY. Nunca se envían al navegador.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store",
  "Vary": "Origin"
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" }
  });
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, max)
    : "";
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "Método no permitido." }, 405);
  }

  const authorization = request.headers.get("Authorization") || "";
  const tokenMatch = /^Bearer\s+([^\s]+)$/i.exec(authorization);
  if (!tokenMatch) return json({ error: "Sesión requerida." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "El servicio de gestión de usuarios no está configurado." }, 503);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: authData, error: authError } = await admin.auth.getUser(tokenMatch[1]);
  if (authError || !authData.user) return json({ error: "La sesión no es válida o ha expirado." }, 401);

  const { data: callerProfile, error: profileError } = await admin
    .from("profiles")
    .select("role")
    .eq("id", authData.user.id)
    .maybeSingle();

  if (profileError) return json({ error: "No se pudieron verificar los permisos de administrador." }, 503);
  if (callerProfile?.role !== "admin") return json({ error: "Solo un administrador puede gestionar usuarios." }, 403);

  if (request.method === "GET") {
    const authUsers = [];
    for (let page = 1; page <= 10; page += 1) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return json({ error: "No se pudo cargar el listado de cuentas." }, 502);
      const pageUsers = Array.isArray(data.users) ? data.users : [];
      authUsers.push(...pageUsers);
      if (pageUsers.length < 1000) break;
    }

    const ids = authUsers.map((user) => user.id);
    const profileById = new Map();
    if (ids.length) {
      const { data: profiles, error } = await admin
        .from("profiles")
        .select("id,name,role,referral_code,created_at")
        .in("id", ids);
      if (error) return json({ error: "No se pudieron cargar los perfiles de usuario." }, 502);
      for (const profile of profiles || []) profileById.set(profile.id, profile);
    }

    const users = authUsers.map((user) => {
      const profile = profileById.get(user.id);
      return {
        id: user.id,
        email: user.email || "",
        name: profile?.name || "",
        role: profile?.role || "pending",
        referral_code: profile?.referral_code || null,
        created_at: user.created_at || profile?.created_at || null,
        last_sign_in_at: user.last_sign_in_at || null,
        email_confirmed: Boolean(user.email_confirmed_at)
      };
    }).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));

    return json({ users, total: users.length });
  }

  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "La solicitud no contiene JSON válido." }, 400);
  }

  const name = cleanText(payload.name, 80);
  const email = cleanText(payload.email, 254).toLowerCase();
  const password = typeof payload.password === "string" ? payload.password : "";
  const role = payload.role;

  if (name.length < 2) return json({ error: "Introduce un nombre de al menos 2 caracteres." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Introduce un correo electrónico válido." }, 400);
  if (password.length < 10 || password.length > 72) return json({ error: "La contraseña debe tener entre 10 y 72 caracteres." }, 400);
  if (role !== "staff" && role !== "admin") return json({ error: "El rol solicitado no está permitido." }, 400);

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name }
  });

  if (createError || !created.user) {
    const message = createError?.message || "";
    if (/already|registered|exists/i.test(message)) {
      return json({ error: "Ya existe una cuenta con ese correo." }, 409);
    }
    return json({ error: "No se pudo crear la cuenta. Comprueba los datos e inténtalo de nuevo." }, 400);
  }

  // El trigger existente crea el perfil pending y su código de vendedor.
  // Solo después de crear la identidad se asigna el rol solicitado.
  const { data: updatedProfile, error: updateError } = await admin
    .from("profiles")
    .update({ name, role })
    .eq("id", created.user.id)
    .select("id,name,role,referral_code,created_at")
    .maybeSingle();

  if (updateError || !updatedProfile) {
    // No se elimina la identidad creada: el perfil permanece pending y sin acceso.
    return json({
      error: "La cuenta se creó, pero quedó pendiente de asignación de rol. No puede acceder al panel; vuelve a intentarlo desde Usuarios.",
      user_id: created.user.id,
      role: "pending"
    }, 202);
  }

  return json({
    user: {
      id: created.user.id,
      email: created.user.email || email,
      name: updatedProfile.name,
      role: updatedProfile.role,
      referral_code: updatedProfile.referral_code || null,
      created_at: created.user.created_at || updatedProfile.created_at || null,
      last_sign_in_at: null,
      email_confirmed: true
    }
  }, 201);
});
