import { supabaseAdmin } from "./supabase";
import { TEST_TEACHER_USER_IDS } from "./chat";

/**
 * Equipo del profe líder (Gelfis 2026-12-02): el líder (teachers.is_lead)
 * ve de cada colega SOLO nombre, email y teléfono — nada de tarifas,
 * dirección, país, datos bancarios ni notas internas de la academia — y
 * puede dejar notas en su perfil.
 *
 * Las notas van a `admin_notes` (target_type "teacher") con el líder como
 * autor, así Gelfis las ve en /admin/profesores/[id] sin nada nuevo. El
 * líder solo ve las notas escritas por profes líderes: las de Gelfis
 * (tarifas, adelantos, acuerdos) nunca le llegan.
 */

export type LeadTeamNote = {
  id:          string;
  author_id:   string | null;
  author_name: string;
  content:     string;
  created_at:  string;
};

export type LeadTeamMember = {
  teacher_id: string;
  name:       string;
  email:      string;
  phone:      string | null;
  since:      string | null;   // fecha de alta en el equipo (approved_at / created_at)
  notes:      LeadTeamNote[];
};

/**
 * Prefijo de las notas escritas desde /profesor/equipo. Marca qué notas ve
 * el líder: las suyas y las que Gelfis escribe desde "Ver como". Las notas
 * internas de la academia (sin prefijo) nunca le llegan.
 */
export const TEAM_NOTE_PREFIX = "[Equipo] ";
const stripPrefix = (c: string) => c.startsWith(TEAM_NOTE_PREFIX) ? c.slice(TEAM_NOTE_PREFIX.length) : c;

/** teachers.id del usuario si es profe líder; null si no lo es. */
export async function getLeadTeacherId(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin()
    .from("teachers").select("id, is_lead").eq("user_id", userId).maybeSingle();
  const t = data as { id: string; is_lead?: boolean } | null;
  return t?.is_lead ? t.id : null;
}

async function leadUserIds(): Promise<string[]> {
  const { data } = await supabaseAdmin().from("teachers").select("user_id").eq("is_lead", true);
  return ((data ?? []) as Array<{ user_id: string }>).map(r => r.user_id);
}

/** Colegas activos (mismo criterio que la lista de chat del líder). */
export async function listLeadTeam(leadTeacherId: string): Promise<LeadTeamMember[]> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from("teachers")
    .select("id, user_id, approved_at, created_at, users!inner(full_name, email, phone, active, role)")
    .neq("id", leadTeacherId)
    .eq("active", true)
    .eq("users.active", true);

  type U = { full_name: string | null; email: string; phone: string | null; active: boolean; role: string };
  const rows = ((data ?? []) as Array<{ id: string; user_id: string; approved_at: string | null; created_at: string | null; users: U | U[] }>)
    .map(t => ({ ...t, u: Array.isArray(t.users) ? t.users[0] : t.users }))
    .filter(t => !!t.u && t.u.active && t.u.role === "teacher" && !TEST_TEACHER_USER_IDS.includes(t.user_id));
  if (!rows.length) return [];

  // Visibles para el líder: las escritas por líderes + las de /equipo (prefijo).
  const leads = await leadUserIds();
  const base = () => sb.from("admin_notes")
    .select("id, target_id, author_id, content, created_at, users:author_id(full_name)")
    .eq("target_type", "teacher")
    .in("target_id", rows.map(r => r.id));
  const [byLead, byPrefix] = await Promise.all([
    leads.length ? base().in("author_id", leads) : Promise.resolve({ data: [] }),
    base().like("content", `${TEAM_NOTE_PREFIX}%`),
  ]);
  const seen = new Set<string>();
  const notes = [...(byLead.data ?? []), ...(byPrefix.data ?? [])]
    .filter(n => !seen.has((n as { id: string }).id) && seen.add((n as { id: string }).id))
    .sort((a, b) => (b as { created_at: string }).created_at.localeCompare((a as { created_at: string }).created_at));

  const byTeacher = new Map<string, LeadTeamNote[]>();
  for (const n of notes as Array<{ id: string; target_id: string; author_id: string | null; content: string; created_at: string;
    users: { full_name: string | null } | Array<{ full_name: string | null }> | null }>) {
    const a = Array.isArray(n.users) ? n.users[0] : n.users;
    const list = byTeacher.get(n.target_id) ?? [];
    list.push({ id: n.id, author_id: n.author_id, author_name: a?.full_name ?? "Profe líder", content: stripPrefix(n.content), created_at: n.created_at });
    byTeacher.set(n.target_id, list);
  }

  return rows.map(r => ({
    teacher_id: r.id,
    name:       r.u.full_name ?? "Profesor",
    email:      r.u.email,
    phone:      r.u.phone ?? null,
    since:      r.approved_at ?? r.created_at ?? null,
    notes:      byTeacher.get(r.id) ?? [],
  })).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** ¿Es `teacherId` un colega activo visible para el líder? */
export async function isLeadTeamMember(leadTeacherId: string, teacherId: string): Promise<boolean> {
  return (await listLeadTeam(leadTeacherId)).some(m => m.teacher_id === teacherId);
}

export async function createLeadTeamNote(authorUserId: string, teacherId: string, content: string): Promise<LeadTeamNote> {
  const sb = supabaseAdmin();
  const { data, error } = await sb.from("admin_notes")
    .insert({ target_type: "teacher", target_id: teacherId, author_id: authorUserId, content: TEAM_NOTE_PREFIX + content.trim() })
    .select("id, author_id, content, created_at, users:author_id(full_name)")
    .single();
  if (error) throw new Error(error.message);
  const n = data as { id: string; author_id: string | null; content: string; created_at: string;
    users: { full_name: string | null } | Array<{ full_name: string | null }> | null };
  const a = Array.isArray(n.users) ? n.users[0] : n.users;
  return { id: n.id, author_id: n.author_id, author_name: a?.full_name ?? "Profe líder", content: stripPrefix(n.content), created_at: n.created_at };
}

/** Cada autor (el líder, o Gelfis desde "Ver como") solo borra sus propias notas sobre profes. */
export async function deleteLeadTeamNote(authorUserId: string, noteId: string): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  const { data } = await sb.from("admin_notes").select("author_id, target_type").eq("id", noteId).maybeSingle();
  const n = data as { author_id: string | null; target_type: string } | null;
  if (!n) return { ok: false, error: "not_found" };
  if (n.target_type !== "teacher" || n.author_id !== authorUserId) return { ok: false, error: "forbidden" };
  const { error } = await sb.from("admin_notes").delete().eq("id", noteId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

// ── Tasa de cierre (Gelfis 2026-12-02: objetivo llevar a todos al 30 %) ──

export const CLOSE_RATE_GOAL = 30;
export const CLOSE_RATE_WINDOW_DAYS = 90;

export type TeamCloseRate = {
  trials:      number;   // pruebas a las que el alumno ASISTIÓ (leads únicos)
  conversions: number;   // de esos leads, cuántos compraron (leads.converted_at)
  rate:        number | null;  // 0-100; null sin pruebas en la ventana
};

/**
 * Tasa de cierre por profe en los últimos `days` días: de los leads que
 * ASISTIERON a su prueba con ese profe (clase completed + lead con
 * trial_attended_at — muchas pruebas "completed" fueron no-shows, con
 * trial_absent_at), cuántos compraron (leads.converted_at, mismo criterio
 * que /admin/finanzas/profesores). Canceladas y ausencias no cuentan.
 */
export async function getTeamCloseRates(teacherIds: string[], days = CLOSE_RATE_WINDOW_DAYS): Promise<Map<string, TeamCloseRate>> {
  const out = new Map<string, TeamCloseRate>(teacherIds.map(id => [id, { trials: 0, conversions: 0, rate: null }]));
  if (!teacherIds.length) return out;
  const sb = supabaseAdmin();
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { data } = await sb.from("classes")
    .select("teacher_id, lead_id")
    .eq("is_trial", true)
    .eq("status", "completed")
    .in("teacher_id", teacherIds)
    .gte("scheduled_at", since)
    .lte("scheduled_at", new Date().toISOString())
    .not("lead_id", "is", null);
  const leadsBy = new Map<string, Set<string>>();
  for (const c of (data ?? []) as Array<{ teacher_id: string; lead_id: string }>) {
    const s = leadsBy.get(c.teacher_id) ?? new Set<string>();
    s.add(c.lead_id);
    leadsBy.set(c.teacher_id, s);
  }
  const allLeads = [...new Set([...leadsBy.values()].flatMap(s => [...s]))];
  const converted = new Set<string>(), attended = new Set<string>();
  for (let i = 0; i < allLeads.length; i += 200) {
    const { data: ls } = await sb.from("leads").select("id, converted_at, trial_attended_at").in("id", allLeads.slice(i, i + 200)).not("trial_attended_at", "is", null);
    for (const l of (ls ?? []) as Array<{ id: string; converted_at: string | null }>) {
      attended.add(l.id);
      if (l.converted_at) converted.add(l.id);
    }
  }
  for (const [tid, all] of leadsBy) {
    const leads = [...all].filter(id => attended.has(id));
    const trials = leads.length;
    const conversions = leads.filter(id => converted.has(id)).length;
    out.set(tid, { trials, conversions, rate: trials ? (conversions / trials) * 100 : null });
  }
  return out;
}

// ── Disponibilidad del equipo (Gelfis 2026-12-08, petición de Jonathan) ──
// El líder ve el horario semanal de cada colega (solo franjas, sin alumnos),
// cuándo lo cambió por última vez, sus bloqueos/aperturas próximos y cuántas
// clases tiene ya agendadas en los próximos 14 días.

export type TeamAvailability = {
  /** Franjas disponibles por día (0=domingo … 6=sábado), "HH:MM–HH:MM". */
  days:          Record<number, string[]>;
  weeklyMinutes: number;
  updatedAt:     string | null;
  exceptions:    Array<{ date: string; start: string; end: string; kind: "bloqueo" | "apertura"; reason: string | null }>;
  upcomingTrials:  number;   // clases de prueba agendadas en los próximos 14 días
  upcomingRegular: number;   // clases de alumnos (no prueba) agendadas en los próximos 14 días
};

const hhmm = (t: string) => t.slice(0, 5);
const minutesOf = (a: string, b: string) => {
  const [h1, m1] = a.split(":").map(Number), [h2, m2] = b.split(":").map(Number);
  return (h2 * 60 + m2) - (h1 * 60 + m1);
};

/** Minutos semanales disponibles de un profe (para detectar cambios). */
export async function weeklyAvailabilityMinutes(teacherId: string): Promise<number> {
  const { data } = await supabaseAdmin().from("teacher_availability")
    .select("start_time, end_time, available").eq("teacher_id", teacherId);
  return ((data ?? []) as Array<{ start_time: string; end_time: string; available: boolean }>)
    .reduce((s, b) => s + (b.available ? Math.max(0, minutesOf(b.start_time, b.end_time)) : 0), 0);
}

export async function getTeamAvailability(teacherIds: string[]): Promise<Map<string, TeamAvailability>> {
  const out = new Map<string, TeamAvailability>(teacherIds.map(id => [id, { days: {}, weeklyMinutes: 0, updatedAt: null, exceptions: [], upcomingTrials: 0, upcomingRegular: 0 }]));
  if (!teacherIds.length) return out;
  const sb = supabaseAdmin();
  const todayBerlin = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  const in30 = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(Date.now() + 30 * 864e5));
  const [av, ex, cl] = await Promise.all([
    sb.from("teacher_availability").select("teacher_id, day_of_week, start_time, end_time, available, created_at, updated_at")
      .in("teacher_id", teacherIds).order("start_time"),
    sb.from("teacher_availability_exceptions").select("teacher_id, date, start_time, end_time, kind, reason")
      .in("teacher_id", teacherIds).gte("date", todayBerlin).lte("date", in30).order("date").order("start_time"),
    sb.from("classes").select("teacher_id, is_trial").in("teacher_id", teacherIds).eq("status", "scheduled")
      .gte("scheduled_at", new Date().toISOString()).lt("scheduled_at", new Date(Date.now() + 14 * 864e5).toISOString()),
  ]);
  for (const b of (av.data ?? []) as Array<{ teacher_id: string; day_of_week: number; start_time: string; end_time: string; available: boolean; created_at: string; updated_at: string }>) {
    const r = out.get(b.teacher_id)!;
    const ts = b.updated_at > b.created_at ? b.updated_at : b.created_at;
    if (!r.updatedAt || ts > r.updatedAt) r.updatedAt = ts;
    if (!b.available) continue;
    (r.days[b.day_of_week] ??= []).push(`${hhmm(b.start_time)}–${hhmm(b.end_time)}`);
    r.weeklyMinutes += Math.max(0, minutesOf(b.start_time, b.end_time));
  }
  for (const e of (ex.data ?? []) as Array<{ teacher_id: string; date: string; start_time: string; end_time: string; kind: "bloqueo" | "apertura" | null; reason: string | null }>) {
    out.get(e.teacher_id)!.exceptions.push({ date: e.date, start: hhmm(e.start_time), end: hhmm(e.end_time), kind: e.kind ?? "bloqueo", reason: e.reason });
  }
  for (const c of (cl.data ?? []) as Array<{ teacher_id: string; is_trial: boolean | null }>) {
    const r = out.get(c.teacher_id)!;
    if (c.is_trial) r.upcomingTrials++; else r.upcomingRegular++;
  }
  return out;
}

/**
 * Aviso al líder (campana, in-app) cuando un colega cambia su horario
 * semanal: "Sina ha cambiado su disponibilidad: 20 h → 14 h por semana".
 * Nunca falla el guardado.
 */
export async function notifyLeadsOfAvailabilityChange(teacherId: string, beforeMin: number, afterMin: number): Promise<void> {
  try {
    if (beforeMin === afterMin) return;
    const sb = supabaseAdmin();
    const { data: t } = await sb.from("teachers").select("is_lead, users!inner(full_name, role)").eq("id", teacherId).maybeSingle();
    const row = t as { is_lead?: boolean; users: { full_name: string | null; role: string } | Array<{ full_name: string | null; role: string }> } | null;
    const u = row ? (Array.isArray(row.users) ? row.users[0] : row.users) : null;
    if (!row || row.is_lead || u?.role !== "teacher") return;
    const { data: leads } = await sb.from("teachers").select("user_id").eq("is_lead", true).eq("active", true);
    const { createNotification } = await import("./notifications");
    const h = (m: number) => `${Math.round((m / 60) * 10) / 10}`.replace(".", ",");
    const name = (u.full_name ?? "Un profe").split(" ")[0];
    const verb = afterMin < beforeMin ? "ha reducido" : "ha ampliado";
    for (const l of (leads ?? []) as Array<{ user_id: string }>) {
      await createNotification({
        user_id: l.user_id, type: "generic",
        title:   `${name} ${verb} su disponibilidad`,
        body:    `${h(beforeMin)} h → ${h(afterMin)} h por semana. Míralo en Equipo.`,
        link:    "/profesor/equipo",
      });
    }
  } catch (e) {
    console.error("[lead-team] notifyLeadsOfAvailabilityChange:", e);
  }
}
