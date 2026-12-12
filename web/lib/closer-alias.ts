import { supabaseAdmin } from "./supabase";

/**
 * Admin que trabaja como closer (Gelfis 2026-12-12).
 *
 * Gelfis hace de closer él mismo. En vez de entrar con otra cuenta o usar
 * "Ver como", un admin/superadmin que abre /closer/* trabaja sobre la
 * cartera de un usuario closer fijo: system_config.closer_alias_admin
 * (id del usuario closer, hoy "Gelfis Closer"). Leads, tareas, acciones y
 * números cuelgan de ese usuario, así que la rotación post-trial y las
 * métricas siguen funcionando igual que con cualquier closer.
 *
 * Sin la clave, o si el usuario no es un closer activo, no hay alias y el
 * admin vuelve a ser redirigido a /admin como antes.
 */
let cache: { id: string | null; at: number } | null = null;
const TTL_MS = 60_000;

export async function getAdminCloserAliasId(): Promise<string | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.id;
  let id: string | null = null;
  try {
    const sb = supabaseAdmin();
    const { data } = await sb.from("system_config").select("value").eq("key", "closer_alias_admin").maybeSingle();
    const raw = (data as { value?: unknown } | null)?.value;
    const candidate = typeof raw === "string" ? raw.replace(/^"|"$/g, "").trim() : "";
    if (/^[0-9a-f-]{36}$/i.test(candidate)) {
      const { data: u } = await sb.from("users").select("id, role, active").eq("id", candidate).maybeSingle();
      const row = u as { id: string; role: string; active: boolean } | null;
      if (row && row.role === "closer" && row.active) id = row.id;
    }
  } catch { id = null; }
  cache = { id, at: Date.now() };
  return id;
}
