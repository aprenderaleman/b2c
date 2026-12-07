import { supabaseAdmin } from "./supabase";
import { attributeMark, type TrialClassLite } from "./teacher-metrics";

/**
 * Prioridad automática de las clases de prueba (Gelfis 2026-12-07).
 *
 * Cada profe tiene una PUNTUACIÓN = su tasa de cierre de los últimos
 * 90 días (leads que asistieron a su prueba y hoy son alumnos / leads
 * que asistieron). El embudo usa esa puntuación de dos formas
 * (ver trial-slots.ts):
 *
 *   1. A la misma hora gana el profe con más puntuación. El reparto
 *      por "menos pruebas en 30 días" queda solo como desempate.
 *   2. Una hora de un profe se oculta si, ese mismo día y en la misma
 *      franja (mañana / tarde / noche), hay al menos HIDE_MIN_BETTER_SLOTS
 *      horas de profes que cierran claramente mejor (HIDE_MARGIN).
 *
 * Dos protecciones contra el ruido de las muestras pequeñas:
 *
 *   - RODAJE: con menos de RAMP_UP_ATTENDED pruebas asistidas en la
 *     ventana, el profe compite con la media de la academia. Así un
 *     profe nuevo recibe pruebas suficientes para poder medirlo, y uno
 *     con 1 venta en 2 pruebas no adelanta a todos.
 *   - SUAVIZADO: a partir de ahí la tasa se mezcla con la media como si
 *     el profe tuviera PRIOR_WEIGHT pruebas extra "a la media". Con pocas
 *     pruebas pesa la media; con muchas, su tasa real.
 *
 * La asistencia vive en el lead (leads.trial_attended_at) y se atribuye
 * a la clase con attributeMark, igual que el panel del profe. NO se usa
 * leads.profe: ese campo es el anuncio por el que entró el lead, no
 * quién dio la clase.
 */

export const WINDOW_DAYS = 90;
export const RAMP_UP_ATTENDED = 10;
export const PRIOR_WEIGHT = 10;
/** Media usada si la academia no tiene ninguna prueba asistida en la ventana. */
export const FALLBACK_RATE = 0.15;
/** Diferencia mínima de puntuación para que un profe "tape" las horas de otro. */
export const HIDE_MARGIN = 0.05;
/** Horas mejores que debe haber en el mismo día y franja para ocultar una peor. */
export const HIDE_MIN_BETTER_SLOTS = 2;

export type TeacherCloseStats = {
  teacherId: string;
  attended:  number;
  converted: number;
  /** Tasa real (null sin pruebas asistidas). */
  rate:      number | null;
  /** Puntuación que usa el embudo. */
  score:     number;
  /** true mientras compite con la media por tener pocas pruebas. */
  rampUp:    boolean;
};

export type CloseRates = {
  academyRate: number;
  byTeacher:   Map<string, TeacherCloseStats>;
};

export function closeScore(attended: number, converted: number, academyRate: number): number {
  if (attended < RAMP_UP_ATTENDED) return academyRate;
  return (converted + academyRate * PRIOR_WEIGHT) / (attended + PRIOR_WEIGHT);
}

/** ¿Tiene el profe pruebas suficientes para que su tasa sea fiable? */
export function isProven(rates: CloseRates, teacherId: string): boolean {
  const s = rates.byTeacher.get(teacherId);
  return !!s && !s.rampUp;
}

/** Puntuación de un profe; quien no tiene datos compite con la media. */
export function scoreOf(rates: CloseRates, teacherId: string): number {
  return rates.byTeacher.get(teacherId)?.score ?? rates.academyRate;
}

type ClassRow = TrialClassLite & { teacher_id: string };
type LeadRow = { id: string; trial_attended_at: string | null; converted_to_user_id: string | null };

/** Cálculo puro (testeable) a partir de las clases de prueba y sus leads. */
export function computeCloseRates(classes: ClassRow[], leads: LeadRow[], now: Date): CloseRates {
  const sinceMs = now.getTime() - WINDOW_DAYS * 24 * 3600_000;
  const byLead = new Map<string, ClassRow[]>();
  for (const c of classes) {
    if (!c.lead_id) continue;
    const list = byLead.get(c.lead_id) ?? [];
    list.push(c);
    byLead.set(c.lead_id, list);
  }

  const counts = new Map<string, { attended: number; converted: number }>();
  for (const lead of leads) {
    if (!lead.trial_attended_at) continue;
    if (new Date(lead.trial_attended_at).getTime() < sinceMs) continue;
    const trials = byLead.get(lead.id) ?? [];
    const classId = attributeMark(lead.trial_attended_at, trials);
    const cls = trials.find(c => c.id === classId);
    if (!cls) continue;
    const cur = counts.get(cls.teacher_id) ?? { attended: 0, converted: 0 };
    cur.attended += 1;
    if (lead.converted_to_user_id) cur.converted += 1;
    counts.set(cls.teacher_id, cur);
  }

  let totalAtt = 0, totalConv = 0;
  for (const c of counts.values()) { totalAtt += c.attended; totalConv += c.converted; }
  const academyRate = totalAtt > 0 ? totalConv / totalAtt : FALLBACK_RATE;

  const byTeacher = new Map<string, TeacherCloseStats>();
  for (const [teacherId, c] of counts) {
    byTeacher.set(teacherId, {
      teacherId,
      attended:  c.attended,
      converted: c.converted,
      rate:      c.attended > 0 ? c.converted / c.attended : null,
      score:     closeScore(c.attended, c.converted, academyRate),
      rampUp:    c.attended < RAMP_UP_ATTENDED,
    });
  }
  return { academyRate, byTeacher };
}

const PAGE = 1000;
const CACHE_MS = 10 * 60_000;
let cache: { at: number; value: CloseRates } | null = null;

/**
 * Tasas de cierre de todos los profes. Se cachea 10 min en memoria: el
 * embudo público la pide en cada carga de horarios y el dato cambia
 * como mucho unas pocas veces al día.
 */
export async function getCloseRates(opts: { now?: Date; fresh?: boolean } = {}): Promise<CloseRates> {
  const now = opts.now ?? new Date();
  if (!opts.fresh && cache && now.getTime() - cache.at < CACHE_MS) return cache.value;

  const sb = supabaseAdmin();
  const sinceIso = new Date(now.getTime() - WINDOW_DAYS * 24 * 3600_000).toISOString();

  // Leads que asistieron en la ventana.
  const leads: LeadRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("leads")
      .select("id, trial_attended_at, converted_to_user_id")
      .gte("trial_attended_at", sinceIso)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`trial-priority leads: ${error.message}`);
    leads.push(...((data ?? []) as LeadRow[]));
    if (!data || data.length < PAGE) break;
  }

  // Todas las clases de prueba de esos leads (con cualquier profe y de
  // cualquier fecha: la marca pertenece a la última prueba ya empezada).
  const classes: ClassRow[] = [];
  const leadIds = leads.map(l => l.id);
  for (let i = 0; i < leadIds.length; i += 150) {
    const { data, error } = await sb
      .from("classes")
      .select("id, lead_id, teacher_id, status, scheduled_at, duration_minutes")
      .eq("is_trial", true)
      .is("deleted_at", null)
      .in("lead_id", leadIds.slice(i, i + 150));
    if (error) throw new Error(`trial-priority classes: ${error.message}`);
    classes.push(...((data ?? []) as ClassRow[]));
  }

  const value = computeCloseRates(classes, leads, now);
  cache = { at: now.getTime(), value };
  return value;
}

// ─────────────────────────────────────────────────────────
// Reglas del embudo (puras)
// ─────────────────────────────────────────────────────────

export type Franja = "manana" | "tarde" | "noche";

export function franjaOfBerlinHour(hour: number): Franja {
  if (hour < 12) return "manana";
  if (hour < 18) return "tarde";
  return "noche";
}

/**
 * Oculta las horas de profes que cierran claramente peor cuando, en el
 * mismo día y franja, hay suficientes horas de profes mejores. `groupKey`
 * es "fecha Berlín|franja". Nunca deja un grupo vacío: las horas del
 * mejor profe del grupo siempre se quedan.
 *
 * Solo tapan las horas de profes ya MEDIDOS (`proven`, fuera de rodaje).
 * Un profe en rodaje compite con la media pero aún no ha demostrado
 * nada: sin esta condición, un profe nuevo con 0 pruebas ocultaba todas
 * las horas de otro en cuanto este bajaba 5 puntos de la media.
 */
export function hideOutclassedSlots<T extends { groupKey: string; score: number; proven: boolean }>(slots: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const s of slots) {
    const list = groups.get(s.groupKey) ?? [];
    list.push(s);
    groups.set(s.groupKey, list);
  }
  return slots.filter(s => {
    const peers = groups.get(s.groupKey) ?? [];
    const better = peers.filter(p => p.proven && p.score - s.score >= HIDE_MARGIN).length;
    return better < HIDE_MIN_BETTER_SLOTS;
  });
}
