import { supabaseAdmin } from "./supabase";

/**
 * Plan Club (145 €/mes · "Schule + Hans + Club", plan Habla de SCHULE).
 * El alumno paga en el Stripe de SCHULE y SCHULE lo da de alta aquí vía
 * POST /api/internal/club/member con conversion_source = 'schule_habla'
 * y 0 clases. Reglas (Gelfis 2026-12-12): sin Garantía de Nivel, sin
 * clases privadas, sin profesor ni chat con profesor; solo Club, SCHULE,
 * Hans y el chat con Stiv.
 */
export const CLUB_ONLY_SOURCE = "schule_habla";

export function isClubOnlyRow(s: { conversion_source?: string | null; clases_totales?: number | null } | null | undefined): boolean {
  return !!s && s.conversion_source === CLUB_ONLY_SOURCE && (s.clases_totales ?? 0) === 0;
}

export async function isClubOnlyStudent(studentId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from("students").select("conversion_source, clases_totales").eq("id", studentId).maybeSingle();
  return isClubOnlyRow(data as { conversion_source: string | null; clases_totales: number | null } | null);
}

export async function isClubOnlyUser(userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from("students").select("conversion_source, clases_totales").eq("user_id", userId).maybeSingle();
  return isClubOnlyRow(data as { conversion_source: string | null; clases_totales: number | null } | null);
}

/**
 * Dúo y Trío no tienen Garantía de Nivel (Gelfis 2026-12-12). Se reconocen
 * por el ritmo del plan ("duo_2sem", "trio_3sem"…) o, si el alta llegó sin
 * ritmo, por la última oferta que un profe o closer le envió al lead.
 */
export const isGroupRitmo = (ritmo: string | null | undefined): boolean => /^(duo|trio)/i.test((ritmo ?? "").trim());

export async function isGroupPlanStudent(studentId: string, ritmo?: string | null): Promise<boolean> {
  if (isGroupRitmo(ritmo)) return true;
  const sb = supabaseAdmin();
  const { data: st } = await sb.from("students").select("lead_id, oferta_id").eq("id", studentId).maybeSingle();
  const s = st as { lead_id: string | null; oferta_id: string | null } | null;
  if (!s) return false;
  if (s.oferta_id) {
    const { data: o } = await sb.from("ofertas_enviadas").select("ritmo").eq("id", s.oferta_id).maybeSingle();
    if (isGroupRitmo((o as { ritmo: string | null } | null)?.ritmo)) return true;
  }
  if (!s.lead_id) return false;
  const { data: last } = await sb.from("ofertas_enviadas").select("ritmo, teacher_id, closer_id")
    .eq("lead_id", s.lead_id).order("created_at", { ascending: false }).limit(5);
  const humana = ((last ?? []) as Array<{ ritmo: string | null; teacher_id: string | null; closer_id: string | null }>)
    .find(o => o.teacher_id || o.closer_id);
  return isGroupRitmo(humana?.ritmo);
}

/** ¿Este estudiante NO tiene Garantía de Nivel? (Plan Club, Dúo o Trío). */
export async function hasNoGuarantee(studentId: string, ritmo?: string | null): Promise<boolean> {
  return (await isClubOnlyStudent(studentId)) || (await isGroupPlanStudent(studentId, ritmo));
}

/** Entradas del menú que un alumno del Plan Club no necesita (no tiene clases, apuntes ni certificados). */
export const CLUB_ONLY_HIDDEN_NAV = new Set(["/estudiante/clases", "/estudiante/apuntes", "/estudiante/certificados", "/estudiante?ayuda=1"]);
