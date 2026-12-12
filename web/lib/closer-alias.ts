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

// ── Cartera compartida (Gelfis 2026-12-12) ──────────────────────────────
// Cada lead sigue siendo de UN closer (leads.closer_id). El closer alias
// del admin (Gelfis) además VE y puede trabajar los leads de los demás
// closers activos. Para no pisarse, la cola y la ficha muestran quién
// "lleva" el lead: el autor de la última acción de closer (no nota) de
// los últimos HOLD_DAYS días.

export const HOLD_DAYS = 7;
export const HOLD_MS = HOLD_DAYS * 24 * 3_600_000;

/** Ids de closer cuyos leads puede ver y trabajar este closer. */
export async function closerScopeIds(closerId: string): Promise<string[]> {
  const alias = await getAdminCloserAliasId();
  if (!alias || alias !== closerId) return [closerId];
  const { data } = await supabaseAdmin()
    .from("users").select("id").eq("role", "closer").eq("active", true);
  const ids = new Set<string>([closerId]);
  for (const r of (data ?? []) as Array<{ id: string }>) ids.add(r.id);
  return [...ids];
}

/** ¿Puede este closer abrir y trabajar un lead asignado a leadCloserId? */
export async function canWorkLead(closerId: string, leadCloserId: string | null | undefined): Promise<boolean> {
  if (!leadCloserId) return false;
  if (leadCloserId === closerId) return true;
  return (await closerScopeIds(closerId)).includes(leadCloserId);
}

/** Nombre de pila por id de usuario. El alias del admin se muestra como "Gelfis". */
export async function closerFirstNames(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (uniq.length === 0) return out;
  const { data } = await supabaseAdmin().from("users").select("id, full_name").in("id", uniq);
  for (const r of (data ?? []) as Array<{ id: string; full_name: string | null }>) {
    out.set(r.id, (r.full_name ?? "").trim().split(/\s+/)[0] || "Closer");
  }
  return out;
}
