/**
 * Club de conversación de los sábados — reglas puras (sin DB).
 *
 * Decisiones de Gelfis (2026-12-09):
 *   - Sábados a las 16:00 de Berlín, 50 minutos. Hora viable para todos
 *     los profes (Sina está en Chile: 12:00 en invierno europeo).
 *   - Asistir es opcional; el alumno confirma con un botón.
 *   - Puede desapuntarse hasta el viernes a las 18:00 de Berlín. Después
 *     la clase cuenta como usada aunque no venga.
 *   - Puede apuntarse hasta que empiece la clase (cupo ilimitado).
 *   - Aviso al admin al pasar de 10 apuntados (abrir segundo grupo).
 */
import { berlinWallClockToIso } from "./schedule";

export const CLUB_HOUR = "16:00";
export const CLUB_DURATION_MIN = 50;
export const CLUB_CUTOFF_HOUR = "18:00";
export const CLUB_SPLIT_THRESHOLD = 10;
/** Un profe puede soltar su sábado hasta 72 h antes; después, vía admin. */
export const CLUB_RELEASE_LIMIT_H = 72;
/** Sábados que los profes ven por adelantado para tomar turno. */
export const CLUB_TEACHER_WEEKS = 8;
export const CLUB_TITLE = "Club de conversación · sábado";
/** Clases grupales que suma cada mes de plan (una por sábado ≈ 4/mes). */
export const CLUB_CLASSES_PER_MONTH = 4;

const BERLIN = "Europe/Berlin";

/** Fecha (YYYY-MM-DD) y día de la semana (0=dom … 6=sáb) en Berlín. */
function berlinYmdDow(d: Date): { ymd: string; dow: number } {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const wd = new Intl.DateTimeFormat("en-GB", { timeZone: BERLIN, weekday: "short" }).format(d);
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { ymd, dow: map[wd] ?? 0 };
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Inicio (ISO UTC) de la clase del sábado `ymd`. */
export function clubStartIso(ymd: string): string {
  return berlinWallClockToIso(ymd, CLUB_HOUR);
}

/**
 * Inicios (ISO UTC) de los próximos `n` sábados cuya clase aún no ha
 * terminado. Si hoy es sábado y la clase sigue en curso, se incluye.
 */
export function nextClubStarts(now: Date, n: number): string[] {
  const { ymd, dow } = berlinYmdDow(now);
  let sat = addDaysYmd(ymd, (6 - dow + 7) % 7);
  const out: string[] = [];
  while (out.length < n) {
    const start = clubStartIso(sat);
    if (new Date(start).getTime() + CLUB_DURATION_MIN * 60_000 > now.getTime()) out.push(start);
    sat = addDaysYmd(sat, 7);
  }
  return out;
}

/** Límite para desapuntarse: el viernes anterior a las 18:00 de Berlín. */
export function clubCutoffIso(startIso: string): string {
  const { ymd } = berlinYmdDow(new Date(startIso));
  return berlinWallClockToIso(addDaysYmd(ymd, -1), CLUB_CUTOFF_HOUR);
}

export function canLeaveClub(now: Date, startIso: string): boolean {
  return now.getTime() < new Date(clubCutoffIso(startIso)).getTime();
}

export function canJoinClub(now: Date, startIso: string): boolean {
  return now.getTime() < new Date(startIso).getTime();
}

/**
 * Clases grupales incluidas en un plan de `months` meses. Se presentan
 * sumadas a las individuales como "clases totales" (decisión de Gelfis).
 */
export function clubClassesForMonths(months: number | null | undefined): number {
  if (!months || months <= 0 || !Number.isFinite(months)) return 0;
  return Math.round(months) * CLUB_CLASSES_PER_MONTH;
}

/**
 * Clases del Club que incluye un plan: número FIJO por plan, calculado con
 * el ritmo Estándar (8 privadas/mes), sin importar el ritmo del alumno
 * (Gelfis 2026-12-12): 32 → 16, 48 → 24, 92 → 48. Igual que en la landing.
 */
export const CLUB_REFERENCE_PER_MONTH = 8;
export function clubClassesForPlan(individuales: number | null | undefined): number {
  if (!individuales || individuales <= 0 || !Number.isFinite(individuales)) return 0;
  return Math.ceil(individuales / CLUB_REFERENCE_PER_MONTH) * CLUB_CLASSES_PER_MONTH;
}

/** Meses de un plan: clases individuales / clases al mes (redondeo arriba). */
export function planMonths(individuales: number | null | undefined, porMes: number | null | undefined): number | null {
  if (!individuales || !porMes || individuales <= 0 || porMes <= 0) return null;
  return Math.ceil(individuales / porMes);
}

/**
 * Texto del plan con el Club incluido, para la pantalla de pago:
 * "8 clases privadas/mes + Club de conversación los sábados ·
 *  140 clases en total (92 privadas + 48 del Club)".
 * null si faltan datos.
 */
export function planWithClubText(individuales: number | null | undefined, porMes: number | null | undefined): string | null {
  if (!individuales || !porMes || individuales <= 0 || porMes <= 0) return null;
  const grupales = clubClassesForPlan(individuales);
  return `${porMes} clases privadas/mes + Club de conversación los sábados · ${individuales + grupales} clases en total (${individuales} privadas + ${grupales} del Club)`;
}

export function canReleaseClub(now: Date, startIso: string): boolean {
  return new Date(startIso).getTime() - now.getTime() > CLUB_RELEASE_LIMIT_H * 3600_000;
}

/** Alumnos convertidos desde esta fecha compraron el plan con el club dentro ("clases totales"). */
export const CLUB_PLAN_DESDE = "2026-12-10";
