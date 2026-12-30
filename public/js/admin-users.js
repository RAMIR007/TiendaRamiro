// Gestión de usuarios del panel RamiroX Market.
// La Edge Function valida el JWT y el rol admin en cada petición.

const ADMIN_USERS_ENDPOINT = SUPABASE_CONFIG.url + "/functions/v1/admin-users";
let adminUsersCache = [];

function adminUserRoleLabel(role) {
  if (role === "admin") return "Administrador";
  if (role === "staff") return "Vendedor";
  return "Pendiente";
}

function formatAdminUserDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("es", { year: "numeric", month: "short", day: "2-digit" });
}

function setAdminUsersStatus(message, isError = false) {
  const status = document.getElementById("adminUsersStatus");
  if (!status) return;
  status.textContent = message || "";
  status.classList.toggle("field-error", Boolean(isError));
}

async function requestAdminUsers(method = "GET", body) {
  const token = await getAccessToken();
  if (!token) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
  const response = await fetch(ADMIN_USERS_ENDPOINT, {
    method,
    headers: {
      apikey: SUPABASE_CONFIG.publishableKey,
      Authorization: "Bearer " + token,
      "Content-Type": "application/json"
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store"
  });
  let payload = {};
  try { payload = await response.json(); } catch { /* respuesta sin JSON */ }
  if (!response.ok) {
    const error = new Error(payload.error || "No se pudo completar la operación.");
    error.status = response.status;
    throw error;
  }
  return payload;
}

function renderAdminUsers() {
  const body = document.getElementById("adminUsersTableBody");
  const count = document.getElementById("adminUsersCount");
  if (!body) return;
  if (count) count.textContent = String(adminUsersCache.length);
  if (!adminUsersCache.length) {
    body.innerHTML = '<tr><td colspan="5" class="table-empty">No hay cuentas registradas.</td></tr>';
    return;
  }
  body.innerHTML = adminUsersCache.map((user) => {
    const roleClass = user.role === "admin" ? "admin-user-role--admin" : user.role === "staff" ? "admin-user-role--staff" : "admin-user-role--pending";
    const confirmed = user.email_confirmed ? "Correo confirmado" : "Correo sin confirmar";
    return '<tr>' +
      '<td><strong>' + escapeHtml(user.name || "Sin nombre") + '</strong></td>' +
      '<td><span class="admin-user-email">' + escapeHtml(user.email || "—") + '</span><small>' + confirmed + '</small></td>' +
      '<td><span class="admin-user-role ' + roleClass + '">' + escapeHtml(adminUserRoleLabel(user.role)) + '</span></td>' +
      '<td>' + escapeHtml(formatAdminUserDate(user.created_at)) + '</td>' +
      '<td>' + escapeHtml(formatAdminUserDate(user.last_sign_in_at)) + '</td>' +
      '</tr>';
  }).join("");
}

async function loadAdminUsers() {
  const refresh = document.getElementById("refreshAdminUsersBtn");
  if (refresh) { refresh.disabled = true; refresh.textContent = "Actualizando…"; }
  setAdminUsersStatus("Cargando cuentas…");
  try {
    const payload = await requestAdminUsers("GET");
    adminUsersCache = Array.isArray(payload.users) ? payload.users : [];
    renderAdminUsers();
    setAdminUsersStatus(adminUsersCache.length + " cuenta(s) registradas.");
  } catch (error) {
    setAdminUsersStatus(error.message || "No se pudo cargar el listado.", true);
  } finally {
    if (refresh) { refresh.disabled = false; refresh.textContent = "↻ Actualizar usuarios"; }
  }
}

async function createAdminManagedUser(event) {
  event.preventDefault();
  const form = document.getElementById("adminUserCreateForm");
  const submit = document.getElementById("createAdminUserBtn");
  const name = document.getElementById("adminUserName")?.value.trim() || "";
  const email = document.getElementById("adminUserEmail")?.value.trim() || "";
  const password = document.getElementById("adminUserPassword")?.value || "";
  const role = document.getElementById("adminUserRole")?.value || "staff";
  if (!form || !form.reportValidity()) return;
  if (password.length < 10) {
    setAdminUsersStatus("La contraseña inicial debe tener al menos 10 caracteres.", true);
    return;
  }
  if (submit) { submit.disabled = true; submit.textContent = "Creando cuenta…"; }
  setAdminUsersStatus("Creando la cuenta y asignando permisos…");
  try {
    const result = await requestAdminUsers("POST", { name, email, password, role });
    if (result.user) {
      form.reset();
      setAdminUsersStatus("Cuenta creada: " + result.user.email + " · " + adminUserRoleLabel(result.user.role) + ".");
    } else {
      setAdminUsersStatus(result.error || "La cuenta quedó pendiente. Revisa el listado.", true);
    }
    await loadAdminUsers();
  } catch (error) {
    setAdminUsersStatus(error.message || "No se pudo crear la cuenta.", true);
  } finally {
    if (submit) { submit.disabled = false; submit.textContent = "Crear usuario"; }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("adminUserCreateForm")?.addEventListener("submit", createAdminManagedUser);
  document.getElementById("refreshAdminUsersBtn")?.addEventListener("click", loadAdminUsers);
});
