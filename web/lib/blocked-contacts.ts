/**
 * Contactos vetados de toda la academia (Gelfis 2026-12-21).
 *
 * La lista vive en system_config.blocked_contacts (JSON
 * {"phones": ["+34…"], "emails": ["…"]}) — nunca en el código, para no
 * versionar datos personales. Un contacto de la lista:
 *  - no recibe NINGÚN WhatsApp (sendWhatsapp* en lib/whatsapp.ts),
 *  - no recibe NINGÚN email, ni siquiera los críticos (lib/email/send.ts),
 *  - no puede reservar clase de prueba ni sesión con closer
 *    (rutas /api/public/book-*).
 * Teléfono por dígitos, email en minúsculas: un registro nuevo con el
 * mismo número o correo también queda fuera. Cache 60 s.
 */
type Sets = { phones: Set<string>; emails: Set<string> };
let _cache: { v: Sets; ts: number } | null = null;
const TTL_MS = 60_000;

async function loadSets(): Promise<Sets> {
  if (_cache && Date.now() - _cache.ts < TTL_MS) return _cache.v;
  const empty: Sets = { phones: new Set(), emails: new Set() };
  try {
    const { supabaseAdmin } = await import("./supabase");
    const { data } = await supabaseAdmin()
      .from("system_config").select("value").eq("key", "blocked_contacts").maybeSingle();
    const raw = (data as { value?: string } | null)?.value;
    const parsed = raw ? (JSON.parse(raw) as { phones?: string[]; emails?: string[] }) : {};
    const v: Sets = {
      phones: new Set((parsed.phones ?? []).map(p => p.replace(/\D/g, "")).filter(Boolean)),
      emails: new Set((parsed.emails ?? []).map(e => e.trim().toLowerCase()).filter(Boolean)),
    };
    _cache = { v, ts: Date.now() };
    return v;
  } catch {
    // Si falla la lectura, usamos la última lista conocida (o vacía).
    return _cache?.v ?? empty;
  }
}

export async function isBlockedPhone(phone: string | null | undefined): Promise<boolean> {
  const d = (phone ?? "").replace(/\D/g, "");
  if (!d) return false;
  return (await loadSets()).phones.has(d);
}

export async function isBlockedEmail(email: string | null | undefined): Promise<boolean> {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) return false;
  return (await loadSets()).emails.has(e);
}

export async function isBlockedContact(c: { email?: string | null; phone?: string | null }): Promise<boolean> {
  return (await isBlockedEmail(c.email)) || (await isBlockedPhone(c.phone));
}

/** Respuesta neutra para las rutas de reserva. */
export const BLOCKED_BOOKING_RESPONSE = {
  error:   "booking_not_available",
  message: "No es posible agendar esta clase en este momento.",
} as const;
