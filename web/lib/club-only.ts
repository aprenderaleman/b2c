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

/** Entradas del menú que un alumno del Plan Club no necesita (no tiene clases, apuntes ni certificados). */
export const CLUB_ONLY_HIDDEN_NAV = new Set(["/estudiante/clases", "/estudiante/apuntes", "/estudiante/certificados", "/estudiante?ayuda=1"]);
