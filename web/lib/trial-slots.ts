import { supabaseAdmin } from "./supabase";
import { getCalendarBusy } from "./google-calendar";
import { getConnectedTeacherIds, getTeacherCalendarBusy } from "./google-calendar-oauth";
import {
  getCloseRates, scoreOf, isProven, franjaOfBerlinHour, hideOutclassedSlots, type CloseRates,
} from "./trial-priority";

/**
 * Trial-slot computation for the public funnel.
 *
 * Algorithm:
 *   1. Pull every active teacher with `accepts_trials = true`. This
 *      is the rotation pool. If empty → no slots.
 *   2. For each pool teacher, fetch their weekly `teacher_availability`
 *      windows + every `scheduled` / `live` class in the lookahead
 *      horizon (30 min apart from `now`).
 *   3. For each Berlin-day in the horizon, walk each teacher's
 *      availability windows for that weekday and carve out 30-min
 *      blocks that don't overlap any of their existing classes.
 *      Days with no availability simply produce no slots; weekend
 *      days appear iff at least one trial-eligible teacher has a
 *      Sat/Sun window in `teacher_availability`.
 *   4. Aggregate the resulting candidate slots across teachers and
 *      bucket by exact ISO timestamp. Each timestamp picks the
 *      eligible teacher with the HIGHEST trial close rate (see
 *      trial-priority.ts, Gelfis 2026-12-07). Ties → the teacher with
 *      the FEWEST trial classes in the last 30 days, then least
 *      recent trial. Hours of teachers who close clearly worse are
 *      hidden when better ones have room in the same day and franja.
 *   5. Cap the response at 60 slots so the UI stays snappy.
 *
 * Returns an empty array if the 14-day window is dry; the caller can
 * extend to 30 days (per spec) by passing `horizonDays = 30`.
 */

const BERLIN_TZ = "Europe/Berlin";
// Clases de prueba: máximo 10 días vista y SIN ampliación (Gelfis
// 2026-11-24). Datos jul–nov: reservas con ≥8 días de antelación
// convierten al 2 % (vs 7–10 % con 1–7 días). Si no hay huecos en
// 10 días, el embudo muestra lista de espera en vez de fechas lejanas.
export const TRIAL_HORIZON_DAYS = 10;
// Clases normales de alumnos (self-service): conservan 15 → 30 días.
const DEFAULT_HORIZON_DAYS = 15;
const EXTENDED_HORIZON_DAYS = 30;
const TRIAL_MINUTES = 40;
// Pausa mínima entre clases (petición de los profes, Gelfis
// 2026-09-17): 10 min de respiro. Se aplica de dos formas:
//   a) La rejilla de slots pasa de 40 a 50 min (09:00, 09:50, 10:40…)
//      — dos trials nuevos nunca quedan back-to-back.
//   b) El collision check infla cada bloque ocupado ±10 min, así
//      tampoco se ofrecen huecos pegados a clases ya reservadas fuera
//      de rejilla (reagendadas, clases regulares a horas sueltas).
// Historial: 60 min hasta 2026-06-24, luego 40 min back-to-back.
const BREAK_MINUTES = 10;
const SLOT_GRANULARITY_MIN = TRIAL_MINUTES + BREAK_MINUTES;
const MIN_LEAD_TIME_HOURS = 4;              // can't book within 4h of now
// Generous cap so all 15 days fit even with Gelfis's wide
// 12-hour weekday windows. Worst-case math is 15 days × ~45
// slots/day ≈ 675; bumping to 800 leaves headroom for slightly
// wider windows and multi-teacher rotation. The Calendly-style
// picker only shows the slots for the day the lead clicks, so
// the rendering cost is independent of total returned count.
const MAX_RESULTS = 800;

export type TrialSlot = {
  startIso:    string;            // exact UTC ISO start
  teacherId:   string;
  teacherName: string;
};

type AvailabilityRow = {
  teacher_id:   string;
  day_of_week:  number;            // 0 (Sun) — 6 (Sat)
  start_time:   string;            // "09:00:00"
  end_time:     string;            // "18:00:00"
  available:    boolean;
  valid_from:   string | null;
  valid_until:  string | null;
};

type TeacherRow = {
  id:           string;
  user_id:      string;
  full_name:    string | null;
  email:        string;
  trial_count_30d: number;
  last_trial_at:   string | null;
  /** Tasa de cierre suavizada (trial-priority). 0 fuera del embudo de trials. */
  close_score:     number;
  /** Fuera de rodaje: su tasa ya es fiable y puede tapar horas de otros. */
  close_proven:    boolean;
};

type SlotOpts = {
  onlyTeacherId?:   string;
  /** true → NO filtra por accepts_trials (agendado de clases normales,
   *  donde el profe del alumno puede no aceptar trials). */
  anyTeacher?:      boolean;
  /** Duración del bloque a ofrecer. Default: TRIAL_MINUTES (40). */
  durationMinutes?: number;
  /** Antelación mínima en horas. Default: MIN_LEAD_TIME_HOURS (4). */
  minLeadHours?:    number;
  /** Clases que no cuentan como ocupado (las que se están moviendo). */
  excludeClassIds?: string[];
};

/**
 * Public entrypoint for the funnel.
 * Returns up to MAX_RESULTS upcoming free slots. Auto-extends from 14
 * to 30 days if the shorter window came up empty.
 */
export async function listTrialSlots(
  opts: SlotOpts = {},
): Promise<TrialSlot[]> {
  return computeSlots(TRIAL_HORIZON_DAYS, opts);
}

async function listWideSlots(opts: SlotOpts): Promise<TrialSlot[]> {
  const first = await computeSlots(DEFAULT_HORIZON_DAYS, opts);
  if (first.length > 0) return first;
  return computeSlots(EXTENDED_HORIZON_DAYS, opts);
}

/**
 * Huecos libres de UN profesor para clases normales de 50 min
 * (agendado self-service del alumno, fase 3 — Gelfis 2026-10-06).
 * Mismo motor que los trials: disponibilidad semanal − clases ocupadas
 * − bloqueos puntuales − Google Calendar, con pausa de 10 min y
 * antelación mínima de 12 h (regla confirmada).
 */
export async function listTeacherClassSlots(
  teacherId: string,
  extra: { excludeClassIds?: string[]; horizonDays?: number } = {},
): Promise<TrialSlot[]> {
  const opts: SlotOpts = {
    onlyTeacherId:   teacherId,
    anyTeacher:      true,
    durationMinutes: 50,
    minLeadHours:    12,
    excludeClassIds: extra.excludeClassIds,
  };
  return extra.horizonDays ? computeSlots(extra.horizonDays, opts) : listWideSlots(opts);
}

async function computeSlots(
  horizonDays: number,
  opts: SlotOpts = {},
): Promise<TrialSlot[]> {
  const sb = supabaseAdmin();
  const now = new Date();
  const slotMinutes   = opts.durationMinutes ?? TRIAL_MINUTES;
  const granularityMin = slotMinutes + BREAK_MINUTES;
  const minLeadHours  = opts.minLeadHours ?? MIN_LEAD_TIME_HOURS;
  const earliestStart = new Date(now.getTime() + minLeadHours * 3600_000);
  const horizonEnd = new Date(now.getTime() + horizonDays * 24 * 3600_000);

  // 1. Eligible teachers + per-teacher load (last 30 days of trial classes).
  const since30 = new Date(now.getTime() - 30 * 24 * 3600_000).toISOString();

  let teachersQuery = sb
    .from("teachers")
    .select(`
      id, user_id, active, accepts_trials,
      users!inner(full_name, email, active)
    `)
    .eq("active", true)
    .eq("users.active", true);
  // El funnel de trials solo rota entre profes con accepts_trials; el
  // agendado de clases normales (anyTeacher) usa al profe asignado
  // aunque no acepte trials.
  if (!opts.anyTeacher) teachersQuery = teachersQuery.eq("accepts_trials", true);
  const { data: rawTeachers } = await teachersQuery;

  type TeacherRaw = {
    id: string; user_id: string;
    users: { full_name: string | null; email: string } |
           Array<{ full_name: string | null; email: string }>;
  };
  const teacherListAll = ((rawTeachers ?? []) as TeacherRaw[]).map(r => {
    const u = Array.isArray(r.users) ? r.users[0] : r.users;
    return {
      id:        r.id,
      user_id:   r.user_id,
      full_name: u?.full_name ?? null,
      email:     u?.email ?? "",
    };
  });
  // Filtro opcional a UN solo teacher (usado por landing /clase-profe
  // con ?profe=sabine|jonathan). Si el teacher no es eligible se devuelve
  // vacío — la landing muestra "sin huecos" y el lead reintenta / cambia.
  const teacherList = opts.onlyTeacherId
    ? teacherListAll.filter(t => t.id === opts.onlyTeacherId)
    : teacherListAll;
  if (teacherList.length === 0) return [];

  const teacherIds = teacherList.map(t => t.id);

  // Trial counts in last 30d for rotation tiebreak.
  const { data: trialStats } = await sb
    .from("classes")
    .select("teacher_id, scheduled_at")
    .eq("is_trial", true)
    .is("deleted_at", null) // soft-delete guard 2026-07-10
    .in("status", ["scheduled", "live", "completed"])
    .in("teacher_id", teacherIds)
    .gte("scheduled_at", since30);
  const stats = new Map<string, { count: number; latestIso: string }>();
  for (const r of (trialStats ?? []) as Array<{ teacher_id: string; scheduled_at: string }>) {
    const cur = stats.get(r.teacher_id) ?? { count: 0, latestIso: "" };
    cur.count += 1;
    if (r.scheduled_at > cur.latestIso) cur.latestIso = r.scheduled_at;
    stats.set(r.teacher_id, cur);
  }

  // Prioridad por tasa de cierre: solo en el embudo de trials abierto a
  // todo el pool. Con un profe fijo (/clase-profe, reservar, clases
  // normales) no hay nada que priorizar. Si el cálculo falla, el embudo
  // sigue con la rotación de siempre (fail-open).
  const usePriority = !opts.anyTeacher && !opts.onlyTeacherId;
  let closeRates: CloseRates | null = null;
  if (usePriority) {
    try { closeRates = await getCloseRates({ now }); }
    catch (e) { console.error("[trial-slots] sin prioridad por tasa de cierre:", e); }
  }

  const teachers: TeacherRow[] = teacherList.map(t => ({
    ...t,
    trial_count_30d: stats.get(t.id)?.count ?? 0,
    last_trial_at:   stats.get(t.id)?.latestIso || null,
    close_score:     closeRates ? scoreOf(closeRates, t.id) : 0,
    close_proven:    closeRates ? isProven(closeRates, t.id) : false,
  }));

  // 2. Availability windows + existing scheduled classes + bloqueos
  //    puntuales (migración 137) for everyone in the pool.
  const todayBerlin   = new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN_TZ }).format(now);
  const horizonBerlin = new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN_TZ }).format(horizonEnd);
  const [{ data: avail }, { data: existing }, { data: exceptions }] = await Promise.all([
    sb.from("teacher_availability")
      .select("teacher_id, day_of_week, start_time, end_time, available, valid_from, valid_until")
      .in("teacher_id", teacherIds)
      .eq("available", true),
    sb.from("classes")
      .select("id, teacher_id, scheduled_at, duration_minutes")
      .is("deleted_at", null) // soft-delete guard 2026-07-10
      .in("teacher_id", teacherIds)
      .in("status", ["scheduled", "live"])
      .gte("scheduled_at", now.toISOString())
      .lte("scheduled_at", horizonEnd.toISOString()),
    sb.from("teacher_availability_exceptions")
      .select("teacher_id, date, start_time, end_time, kind")
      .in("teacher_id", teacherIds)
      .gte("date", todayBerlin)
      .lte("date", horizonBerlin),
  ]);

  const availByTeacher = new Map<string, AvailabilityRow[]>();
  for (const r of (avail ?? []) as AvailabilityRow[]) {
    const list = availByTeacher.get(r.teacher_id) ?? [];
    list.push(r);
    availByTeacher.set(r.teacher_id, list);
  }

  type Busy = { startMs: number; endMs: number };
  const busyByTeacher = new Map<string, Busy[]>();
  const skipIds = new Set(opts.excludeClassIds ?? []);
  for (const r of (existing ?? []) as Array<{ id: string; teacher_id: string; scheduled_at: string; duration_minutes: number }>) {
    if (skipIds.has(r.id)) continue;
    const startMs = new Date(r.scheduled_at).getTime();
    const list = busyByTeacher.get(r.teacher_id) ?? [];
    list.push({ startMs, endMs: startMs + r.duration_minutes * 60_000 });
    busyByTeacher.set(r.teacher_id, list);
  }

  // Excepciones puntuales (migración 137/138). date + horas son reloj de
  // Berlín; el ancla T12:00Z garantiza que el día Berlín del anchor es
  // exactamente `date` (a mediodía UTC nunca cruza medianoche en Berlín).
  //   - 'bloqueo'  → intervalo ocupado (resta)
  //   - 'apertura' → ventana EXTRA solo para esa fecha (suma, sin recurrir
  //                  semanalmente — "franjas puntuales" estilo Preply)
  type ExceptionRow = { teacher_id: string; date: string; start_time: string; end_time: string; kind: "bloqueo" | "apertura" };
  const openByTeacherDate = new Map<string, Array<{ start_time: string; end_time: string }>>();
  for (const r of (exceptions ?? []) as ExceptionRow[]) {
    if (r.kind === "apertura") {
      const key = `${r.teacher_id}|${r.date}`;
      const list = openByTeacherDate.get(key) ?? [];
      list.push({ start_time: r.start_time, end_time: r.end_time });
      openByTeacherDate.set(key, list);
      continue;
    }
    const anchor = new Date(`${r.date}T12:00:00Z`);
    const list = busyByTeacher.get(r.teacher_id) ?? [];
    list.push({
      startMs: berlinClockToUtcMs(anchor, r.start_time),
      endMs:   berlinClockToUtcMs(anchor, r.end_time),
    });
    busyByTeacher.set(r.teacher_id, list);
  }

  // Seguimientos de leads pendientes (migración 184): 15 min ocupados
  // para que no caiga un trial encima. Best-effort.
  try {
    const { data: segs } = await sb
      .from("lead_seguimientos")
      .select("teacher_id, scheduled_at")
      .in("teacher_id", teacherIds)
      .eq("status", "pendiente")
      .gte("scheduled_at", new Date(now.getTime() - 15 * 60_000).toISOString())
      .lte("scheduled_at", horizonEnd.toISOString());
    for (const r of (segs ?? []) as Array<{ teacher_id: string; scheduled_at: string }>) {
      const startMs = new Date(r.scheduled_at).getTime();
      const list = busyByTeacher.get(r.teacher_id) ?? [];
      list.push({ startMs, endMs: startMs + 15 * 60_000 });
      busyByTeacher.set(r.teacher_id, list);
    }
  } catch (e) {
    console.error("[trial-slots] seguimientos failed (non-fatal):", e instanceof Error ? e.message : e);
  }

  // ── Bonus busy: Google Calendar de Gelfis ─────────────────────
  // Si la env GOOGLE_CALENDAR_ID está seteada Y existe un teacher
  // cuyo email coincide con el calendar id (= Gelfis), añadimos los
  // intervalos `busy` de su calendar personal a SUS busy locales.
  // Así eventos personales (médico, reunión, etc.) bloquean los
  // huecos que el funnel ofrecería para sus trials. Failure-mode:
  // si Google no responde, getCalendarBusy() devuelve [] y el flujo
  // sigue como antes (preferimos un riesgo de conflicto raro a
  // bloquear el funnel entero).
  const gcalEmail = (process.env.GOOGLE_CALENDAR_ID ?? "").toLowerCase();
  if (gcalEmail) {
    const gcalTeacher = teachers.find(t => t.email.toLowerCase() === gcalEmail);
    if (gcalTeacher) {
      const personalBusy = await getCalendarBusy(
        now.toISOString(),
        horizonEnd.toISOString(),
      );
      if (personalBusy.length > 0) {
        const list = busyByTeacher.get(gcalTeacher.id) ?? [];
        list.push(...personalBusy);
        busyByTeacher.set(gcalTeacher.id, list);
      }
    }
  }

  // ── Teacher personal Google Calendars (OAuth) ────────────────
  // For each teacher who connected their personal Google Calendar,
  // fetch busy intervals and merge into their busyByTeacher entry.
  // Fail-open: if any teacher's calendar fails, their slots still
  // appear (better a potential conflict than hiding all availability).
  const poolTeacherIds = teachers.map(t => t.id);
  const connectedIds = await getConnectedTeacherIds(poolTeacherIds);
  if (connectedIds.length > 0) {
    const teacherBusyResults = await Promise.allSettled(
      connectedIds.map(tid =>
        getTeacherCalendarBusy(tid, now.toISOString(), horizonEnd.toISOString())
          .then(intervals => ({ teacherId: tid, intervals })),
      ),
    );
    for (const result of teacherBusyResults) {
      if (result.status === "fulfilled" && result.value.intervals.length > 0) {
        const list = busyByTeacher.get(result.value.teacherId) ?? [];
        list.push(...result.value.intervals);
        busyByTeacher.set(result.value.teacherId, list);
      }
    }
  }

  // 3. Walk each Berlin-day in the horizon, accumulating candidate slots
  //    per teacher.
  type Candidate = { startMs: number; teacher: TeacherRow };
  const candidates: Candidate[] = [];

  const dayCount = horizonDays;
  for (let i = 0; i < dayCount; i++) {
    // Get the Berlin date `i` days from now.
    const dayDate = new Date(now.getTime() + i * 24 * 3600_000);
    const berlinDow = berlinDayOfWeek(dayDate);

    const berlinDate = new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN_TZ }).format(dayDate);

    for (const teacher of teachers) {
      const weekly = (availByTeacher.get(teacher.id) ?? [])
        .filter(w => w.day_of_week === berlinDow)
        .filter(w => isWindowValid(w, dayDate));
      // Franjas puntuales de ESTA fecha → ventanas extra (no recurren).
      const extra = (openByTeacherDate.get(`${teacher.id}|${berlinDate}`) ?? [])
        .map(o => ({ start_time: o.start_time, end_time: o.end_time }));
      const windows = [...weekly, ...extra];

      for (const w of windows) {
        // For each start time in [w.start_time, w.end_time - slot)
        const winStartMs = berlinClockToUtcMs(dayDate, w.start_time);
        const winEndMs   = berlinClockToUtcMs(dayDate, w.end_time);
        const lastValidStart = winEndMs - slotMinutes * 60_000;

        for (let t = winStartMs; t <= lastValidStart; t += granularityMin * 60_000) {
          if (t < earliestStart.getTime()) continue;
          const slotEnd = t + slotMinutes * 60_000;

          // Reject if it overlaps any of this teacher's existing classes,
          // con colchón BREAK_MINUTES a ambos lados (pausa entre clases).
          const busy = busyByTeacher.get(teacher.id) ?? [];
          const bufMs = BREAK_MINUTES * 60_000;
          const collision = busy.some(b => t < b.endMs + bufMs && slotEnd > b.startMs - bufMs);
          if (collision) continue;

          candidates.push({ startMs: t, teacher });
        }
      }
    }
  }

  if (candidates.length === 0) return [];

  // 4. Bucket by exact start time and pick the rotation winner per bucket.
  type Bucket = { startMs: number; teachers: TeacherRow[] };
  const buckets = new Map<number, Bucket>();
  for (const c of candidates) {
    const b = buckets.get(c.startMs);
    if (b) {
      if (!b.teachers.find(t => t.id === c.teacher.id)) b.teachers.push(c.teacher);
    } else {
      buckets.set(c.startMs, { startMs: c.startMs, teachers: [c.teacher] });
    }
  }

  const sortedBuckets = [...buckets.values()].sort((a, b) => a.startMs - b.startMs);

  const berlinHourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: BERLIN_TZ, hour: "2-digit", hourCycle: "h23" });
  const berlinDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN_TZ });

  type Picked = TrialSlot & { groupKey: string; score: number; proven: boolean };
  const picked: Picked[] = [];
  for (const b of sortedBuckets) {
    // Highest close rate first; ties → fewest trials in the last 30d → least
    // recent trial; then alphabetical for determinism.
    const winner = [...b.teachers].sort((a, b) => {
      if (a.close_score !== b.close_score) return b.close_score - a.close_score;
      if (a.trial_count_30d !== b.trial_count_30d) return a.trial_count_30d - b.trial_count_30d;
      const al = a.last_trial_at ?? "";
      const bl = b.last_trial_at ?? "";
      if (al !== bl) return al.localeCompare(bl);
      const an = a.full_name ?? a.email;
      const bn = b.full_name ?? b.email;
      return an.localeCompare(bn);
    })[0];

    const start = new Date(b.startMs);
    picked.push({
      startIso:    start.toISOString(),
      teacherId:   winner.id,
      teacherName: winner.full_name ?? winner.email,
      groupKey:    `${berlinDateFmt.format(start)}|${franjaOfBerlinHour(Number(berlinHourFmt.format(start)))}`,
      score:       winner.close_score,
      proven:      winner.close_proven,
    });
  }

  const visible = closeRates ? hideOutclassedSlots(picked) : picked;
  return visible.slice(0, MAX_RESULTS).map(s => ({
    startIso: s.startIso, teacherId: s.teacherId, teacherName: s.teacherName,
  }));
}

// ─────────────────────────────────────────────────────────
// Berlin TZ helpers — naive implementations using the
// Intl.DateTimeFormat API; good enough for the +1/+2 offset
// jumps that affect this app.
// ─────────────────────────────────────────────────────────

export function berlinDayOfWeek(d: Date): number {
  // 0=Sun … 6=Sat in the Berlin calendar.
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: BERLIN_TZ, weekday: "short",
  });
  const map: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  return map[fmt.format(d)] ?? 0;
}

/** Convert a "clock time in Berlin on the same date as `anchor`" → UTC ms. */
export function berlinClockToUtcMs(anchor: Date, hhmmss: string): number {
  const [hh, mm] = hhmmss.split(":").map(s => parseInt(s, 10));
  // Pull the Berlin Y/M/D for the anchor.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BERLIN_TZ,
    year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(anchor);
  const y = parts.find(p => p.type === "year")!.value;
  const m = parts.find(p => p.type === "month")!.value;
  const d = parts.find(p => p.type === "day")!.value;
  // Build a "Berlin local" datetime by appending the offset Berlin had
  // on that date. Cheap trick: format an anchor at midnight local in
  // Berlin and compare to UTC to derive the offset.
  const offset = berlinOffsetMinutes(new Date(`${y}-${m}-${d}T12:00:00Z`));
  const sign = offset >= 0 ? "+" : "-";
  const oh = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const om = String(Math.abs(offset) % 60).padStart(2, "0");
  const iso = `${y}-${m}-${d}T${String(hh).padStart(2,"0")}:${String(mm).padStart(2,"0")}:00${sign}${oh}:${om}`;
  return new Date(iso).getTime();
}

function berlinOffsetMinutes(d: Date): number {
  // Difference between UTC and Berlin local at this instant, in minutes.
  const utc = d.getTime();
  const berlinNow = new Date(d.toLocaleString("en-US", { timeZone: BERLIN_TZ }));
  const utcNow    = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
  return Math.round((berlinNow.getTime() - utcNow.getTime()) / 60_000);
}

export function isWindowValid(
  w: { valid_from: string | null; valid_until: string | null },
  day: Date,
): boolean {
  const dayIso = day.toISOString().slice(0, 10);
  if (w.valid_from   && dayIso < w.valid_from)  return false;
  if (w.valid_until  && dayIso > w.valid_until) return false;
  return true;
}
