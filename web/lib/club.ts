/**
 * Club de conversación de los sábados — datos y acciones.
 * Reglas puras en lib/club-rules.ts; esquema en migration 171.
 *
 * Modelo:
 *   club_sesiones      una fila por sábado (profe opcional).
 *   club_inscripciones quién se ha apuntado ("Me apunto").
 *   classes.is_club    la clase real; se crea al ASIGNAR PROFE, porque
 *                      todo el código de clases asume que hay profe.
 *
 * Saldo aparte: los participantes de una clase del club entran con
 * counts_as_session = false, así que la DB no descuenta de sus clases
 * individuales; lib/class-balance.ts y la garantía filtran is_club.
 */
import { supabaseAdmin } from "./supabase";
import { createNotification } from "./notifications";
import { createAdminNotification } from "./admin-notifications";
import { getClubChatId, syncClubChat } from "./club-chat";
import {
  CLUB_DURATION_MIN, CLUB_SPLIT_THRESHOLD, CLUB_TEACHER_WEEKS, CLUB_TITLE,
  canJoinClub, canLeaveClub, canReleaseClub, clubCutoffIso, nextClubStarts,
} from "./club-rules";

export type ClubSesion = {
  id: string;
  scheduled_at: string;
  duration_minutes: number;
  teacher_id: string | null;
  class_id: string | null;
  status: "abierta" | "cancelada";
  recordatorio_at: string | null;
  aviso_cupo_at: string | null;
  aviso_profes_at: string | null;
};

const SESION_COLS = "id, scheduled_at, duration_minutes, teacher_id, class_id, status, recordatorio_at, aviso_cupo_at, aviso_profes_at";

/** Interruptor system_config.club_sabado = "on". Por defecto apagado. */
export async function isClubOn(): Promise<boolean> {
  try {
    const { data } = await supabaseAdmin().from("system_config").select("value").eq("key", "club_sabado").maybeSingle();
    return (data as { value?: string } | null)?.value === "on";
  } catch {
    return false;
  }
}

/** Crea (si faltan) las sesiones de los próximos `weeks` sábados. Idempotente. */
export async function ensureUpcomingSesiones(now = new Date(), weeks = 4): Promise<number> {
  const sb = supabaseAdmin();
  // Primer sábado del club (system_config.club_inicio = "YYYY-MM-DD"): antes
  // de esa fecha no se crea ninguna sesión, así nadie ve ni toma sábados previos.
  const { data: ini } = await sb.from("system_config").select("value").eq("key", "club_inicio").maybeSingle();
  const iniYmd = (ini as { value?: string } | null)?.value ?? "";
  const iniDate = /^\d{4}-\d{2}-\d{2}$/.test(iniYmd) ? new Date(`${iniYmd}T00:00:00Z`) : null;
  const from = iniDate && iniDate.getTime() > now.getTime() ? iniDate : now;
  const starts = nextClubStarts(from, weeks);
  const { data: existing } = await sb.from("club_sesiones").select("scheduled_at").in("scheduled_at", starts);
  const have = new Set(((existing ?? []) as Array<{ scheduled_at: string }>).map(r => new Date(r.scheduled_at).toISOString()));
  const missing = starts.filter(s => !have.has(s));
  if (missing.length === 0) return 0;
  const { error } = await sb.from("club_sesiones")
    .upsert(missing.map(s => ({ scheduled_at: s, duration_minutes: CLUB_DURATION_MIN })), { onConflict: "scheduled_at", ignoreDuplicates: true });
  if (error) throw new Error(`club_sesiones: ${error.message}`);
  return missing.length;
}

/** Próximas sesiones abiertas (la clase aún no ha terminado). */
export async function listUpcomingSesiones(now = new Date(), limit = 6): Promise<ClubSesion[]> {
  const since = new Date(now.getTime() - 4 * 3600_000).toISOString();
  const { data } = await supabaseAdmin().from("club_sesiones").select(SESION_COLS)
    .gte("scheduled_at", since).order("scheduled_at", { ascending: true }).limit(limit + 2);
  return ((data ?? []) as ClubSesion[])
    .filter(s => new Date(s.scheduled_at).getTime() + s.duration_minutes * 60_000 > now.getTime())
    .slice(0, limit);
}

async function countInscritos(sesionIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (sesionIds.length === 0) return out;
  const { data } = await supabaseAdmin().from("club_inscripciones").select("sesion_id").in("sesion_id", sesionIds).limit(5000);
  for (const r of (data ?? []) as Array<{ sesion_id: string }>) out.set(r.sesion_id, (out.get(r.sesion_id) ?? 0) + 1);
  return out;
}

async function teacherNames(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return out;
  const { data } = await supabaseAdmin().from("teachers").select("id, users!inner(full_name, email)").in("id", uniq);
  for (const r of (data ?? []) as Array<{ id: string; users: unknown }>) {
    const u = (Array.isArray(r.users) ? r.users[0] : r.users) as { full_name: string | null; email: string } | undefined;
    out.set(r.id, u?.full_name ?? u?.email ?? "");
  }
  return out;
}

export type ClubStudentView = {
  sesionId: string;
  scheduledAt: string;
  durationMinutes: number;
  teacherName: string | null;
  classId: string | null;
  inscrito: boolean;
  inscritos: number;
  canJoin: boolean;
  canLeave: boolean;
  cutoffAt: string;
  /** Clases del club ya hechas por el alumno (contador aparte del plan). */
  usadas: number;
};

/** Clases del club completadas en las que el alumno estaba apuntado. */
export async function getClubUsadas(studentId: string): Promise<number> {
  const { data } = await supabaseAdmin().from("class_participants")
    .select("class_id, class:classes!inner(is_club, status)")
    .eq("student_id", studentId)
    .eq("class.is_club", true)
    .eq("class.status", "completed");
  return (data ?? []).length;
}

/**
 * Lo que ve el alumno: el próximo sábado que YA tiene profe confirmado.
 * Sin profe no se muestra nada (Gelfis 2026-12-09): nadie debe confirmar
 * su asistencia a una clase que quizá no se dé.
 */
export async function getClubForStudent(studentId: string, now = new Date()): Promise<ClubStudentView | null> {
  if (!(await isClubOn())) return null;
  const sesion = (await listUpcomingSesiones(now, CLUB_TEACHER_WEEKS)).find(s => s.status === "abierta" && s.teacher_id);
  if (!sesion) return null;
  const sb = supabaseAdmin();
  const [{ data: mine }, counts, names, usadas] = await Promise.all([
    sb.from("club_inscripciones").select("sesion_id").eq("sesion_id", sesion.id).eq("student_id", studentId).maybeSingle(),
    countInscritos([sesion.id]),
    teacherNames(sesion.teacher_id ? [sesion.teacher_id] : []),
    getClubUsadas(studentId),
  ]);
  const inscrito = Boolean(mine);
  return {
    sesionId: sesion.id,
    scheduledAt: sesion.scheduled_at,
    durationMinutes: sesion.duration_minutes,
    teacherName: sesion.teacher_id ? (names.get(sesion.teacher_id) ?? null) : null,
    classId: sesion.class_id,
    inscrito,
    inscritos: counts.get(sesion.id) ?? 0,
    canJoin: !inscrito && canJoinClub(now, sesion.scheduled_at),
    canLeave: inscrito && canLeaveClub(now, sesion.scheduled_at),
    cutoffAt: clubCutoffIso(sesion.scheduled_at),
    usadas,
  };
}

async function loadSesion(sesionId: string): Promise<ClubSesion | null> {
  const { data } = await supabaseAdmin().from("club_sesiones").select(SESION_COLS).eq("id", sesionId).maybeSingle();
  return (data as ClubSesion | null) ?? null;
}

/** Mete al alumno en la clase real sin descontar de su saldo individual. */
async function attachToClass(classId: string, studentId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabaseAdmin().from("class_participants")
    .upsert({ class_id: classId, student_id: studentId, counts_as_session: false }, { onConflict: "class_id,student_id", ignoreDuplicates: true });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export type ClubActionResult = { ok: true } | { ok: false; error: string };

export async function joinClub(studentId: string, sesionId: string, now = new Date()): Promise<ClubActionResult> {
  if (!(await isClubOn())) return { ok: false, error: "club_off" };
  const sesion = await loadSesion(sesionId);
  if (!sesion || sesion.status !== "abierta") return { ok: false, error: "sesion_no_disponible" };
  if (!sesion.teacher_id) return { ok: false, error: "sin_profe" };
  if (!canJoinClub(now, sesion.scheduled_at)) return { ok: false, error: "ya_empezo" };

  const sb = supabaseAdmin();
  const { data: st } = await sb.from("students").select("subscription_status, users!inner(active)").eq("id", studentId).maybeSingle();
  const u = st ? ((Array.isArray((st as { users: unknown }).users) ? (st as { users: unknown[] }).users[0] : (st as { users: unknown }).users) as { active: boolean } | undefined) : undefined;
  if (!st || (st as { subscription_status: string }).subscription_status !== "active" || !u?.active) {
    return { ok: false, error: "alumno_no_activo" };
  }

  const { error } = await sb.from("club_inscripciones")
    .upsert({ sesion_id: sesionId, student_id: studentId }, { onConflict: "sesion_id,student_id", ignoreDuplicates: true });
  if (error) return { ok: false, error: error.message };

  if (sesion.class_id) {
    const r = await attachToClass(sesion.class_id, studentId);
    if (!r.ok) {
      // Sin acceso al aula la inscripción no sirve: se deshace.
      await sb.from("club_inscripciones").delete().eq("sesion_id", sesionId).eq("student_id", studentId);
      return { ok: false, error: /solapada/i.test(r.error) ? "clase_solapada" : r.error };
    }
  }
  await syncClubChat(sesionId);
  return { ok: true };
}

export async function leaveClub(studentId: string, sesionId: string, now = new Date()): Promise<ClubActionResult> {
  const sesion = await loadSesion(sesionId);
  if (!sesion) return { ok: false, error: "sesion_no_disponible" };
  if (!canLeaveClub(now, sesion.scheduled_at)) return { ok: false, error: "fuera_de_plazo" };
  const sb = supabaseAdmin();
  if (sesion.class_id) {
    await sb.from("class_participants").delete().eq("class_id", sesion.class_id).eq("student_id", studentId);
  }
  const { error } = await sb.from("club_inscripciones").delete().eq("sesion_id", sesionId).eq("student_id", studentId);
  if (error) return { ok: false, error: error.message };
  await syncClubChat(sesionId);
  return { ok: true };
}

/** Crea la clase real de la sesión con ese profe. */
async function createClubClass(sesion: ClubSesion, teacherId: string, createdBy: string | null): Promise<{ ok: true; classId: string } | { ok: false; error: string }> {
  const { data: created, error } = await supabaseAdmin().from("classes").insert({
    type: "group",
    teacher_id: teacherId,
    scheduled_at: sesion.scheduled_at,
    duration_minutes: sesion.duration_minutes,
    title: CLUB_TITLE,
    status: "scheduled",
    is_club: true,
    created_by: createdBy,
  }).select("id").single();
  if (error || !created) return { ok: false, error: /duplicate|unique/i.test(error?.message ?? "") ? "profe_ocupado" : (error?.message ?? "no_se_pudo_crear") };
  return { ok: true, classId: (created as { id: string }).id };
}

/** Apuntados → participantes. Uno a uno: el trigger de solape aborta el lote entero si un solo alumno choca. */
async function attachInscritos(sesionId: string, classId: string): Promise<{ total: number; skipped: number }> {
  const { data: ins } = await supabaseAdmin().from("club_inscripciones").select("student_id").eq("sesion_id", sesionId).limit(2000);
  let skipped = 0;
  for (const r of (ins ?? []) as Array<{ student_id: string }>) {
    const a = await attachToClass(classId, r.student_id);
    if (!a.ok) { skipped++; console.error("club attach failed:", r.student_id, a.error); }
  }
  return { total: (ins ?? []).length, skipped };
}

/**
 * Quita la clase real (el profe soltó el sábado). Las inscripciones se
 * conservan en club_inscripciones y vuelven al aula cuando otro profe
 * tome el turno. Es una clase futura sin historial: se borra; si algo
 * la referencia, se cancela y se oculta.
 */
async function removeClubClass(classId: string): Promise<void> {
  const sb = supabaseAdmin();
  await sb.from("notifications").delete().eq("class_id", classId);
  await sb.from("class_participants").delete().eq("class_id", classId);
  const { error } = await sb.from("classes").delete().eq("id", classId).eq("is_club", true).eq("status", "scheduled");
  if (error) {
    await sb.from("classes").update({ status: "cancelled", deleted_at: new Date().toISOString() }).eq("id", classId).eq("is_club", true);
  }
}

async function loadActiveTeacher(teacherId: string): Promise<{ id: string; user_id: string } | null> {
  const { data } = await supabaseAdmin().from("teachers").select("id, user_id, active, users!inner(active)").eq("id", teacherId).maybeSingle();
  const t = data as { id: string; user_id: string; active: boolean; users: unknown } | null;
  const u = t ? ((Array.isArray(t.users) ? t.users[0] : t.users) as { active: boolean } | undefined) : undefined;
  return t && t.active && u?.active ? { id: t.id, user_id: t.user_id } : null;
}

function sesionEnded(s: ClubSesion, now = new Date()): boolean {
  return new Date(s.scheduled_at).getTime() + s.duration_minutes * 60_000 < now.getTime();
}

/**
 * ADMIN: asigna (o cambia) el profe de una sesión, esté libre o no.
 * La primera vez crea la clase real y mete a todos los apuntados.
 */
export async function assignClubTeacher(args: { sesionId: string; teacherId: string; adminUserId: string | null }): Promise<ClubActionResult & { classId?: string; skipped?: number }> {
  const sb = supabaseAdmin();
  const sesion = await loadSesion(args.sesionId);
  if (!sesion || sesion.status !== "abierta") return { ok: false, error: "sesion_no_disponible" };
  if (sesionEnded(sesion)) return { ok: false, error: "sesion_pasada" };
  const t = await loadActiveTeacher(args.teacherId);
  if (!t) return { ok: false, error: "profe_no_valido" };

  let classId = sesion.class_id;
  if (classId) {
    const { error } = await sb.from("classes").update({ teacher_id: t.id }).eq("id", classId);
    if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? "profe_ocupado" : error.message };
  } else {
    const c = await createClubClass(sesion, t.id, args.adminUserId);
    if (!c.ok) return c;
    classId = c.classId;
  }
  const { error: upErr } = await sb.from("club_sesiones").update({ teacher_id: t.id, class_id: classId }).eq("id", sesion.id);
  if (upErr) return { ok: false, error: upErr.message };

  const { total, skipped } = await attachInscritos(sesion.id, classId);
  await syncClubChat(sesion.id);
  if (sesion.teacher_id !== t.id) {
    await createNotification({
      user_id: t.user_id, type: "class_scheduled",
      title: "Club de conversación del sábado",
      body: `Te asignaron el Club de conversación del ${fechaEs(sesion.scheduled_at)}. ${total} estudiantes anotados por ahora.`,
      link: `/profesor/clases/${classId}`, class_id: classId,
    }).catch(() => null);
  }
  return { ok: true, classId, skipped };
}

/**
 * PROFE: toma un sábado libre. Atómico: el UPDATE solo pasa si la sesión
 * sigue sin profe, así que dos profes no pueden quedarse el mismo turno.
 */
export async function claimClubSesion(args: { sesionId: string; teacherId: string; teacherUserId: string }): Promise<ClubActionResult & { classId?: string }> {
  const sb = supabaseAdmin();
  const sesion = await loadSesion(args.sesionId);
  if (!sesion || sesion.status !== "abierta") return { ok: false, error: "sesion_no_disponible" };
  if (!canJoinClub(new Date(), sesion.scheduled_at)) return { ok: false, error: "sesion_pasada" };
  if (sesion.teacher_id === args.teacherId) return { ok: true, classId: sesion.class_id ?? undefined };
  const t = await loadActiveTeacher(args.teacherId);
  if (!t) return { ok: false, error: "profe_no_valido" };

  const { data: claimed, error } = await sb.from("club_sesiones").update({ teacher_id: t.id })
    .eq("id", sesion.id).is("teacher_id", null).eq("status", "abierta").select("id");
  if (error) return { ok: false, error: error.message };
  if ((claimed ?? []).length !== 1) return { ok: false, error: "ya_tomado" };

  const c = await createClubClass(sesion, t.id, args.teacherUserId);
  if (!c.ok) {
    // Sin aula no hay turno: se libera para que otro profe pueda tomarlo.
    await sb.from("club_sesiones").update({ teacher_id: null }).eq("id", sesion.id).eq("teacher_id", t.id);
    return c;
  }
  await sb.from("club_sesiones").update({ class_id: c.classId }).eq("id", sesion.id);
  await attachInscritos(sesion.id, c.classId);
  await syncClubChat(sesion.id);
  // Si el sábado se había quedado sin profe con alumnos ya confirmados, les avisamos que vuelve a estar en pie.
  await notifyInscritos(sesion.id, "Club de conversación: ya hay profe",
    `El Club del ${fechaEs(sesion.scheduled_at)} ya tiene profe. Tu asistencia sigue confirmada.`);
  return { ok: true, classId: c.classId };
}

/** Campana (solo in-app) a los alumnos que confirmaron un sábado. */
async function notifyInscritos(sesionId: string, title: string, body: string): Promise<number> {
  const sb = supabaseAdmin();
  const { data } = await sb.from("club_inscripciones").select("student:students!inner(user_id)").eq("sesion_id", sesionId).limit(2000);
  let n = 0;
  for (const r of (data ?? []) as Array<{ student: unknown }>) {
    const st = (Array.isArray(r.student) ? r.student[0] : r.student) as { user_id: string } | undefined;
    if (!st?.user_id) continue;
    await createNotification({ user_id: st.user_id, type: "generic", title, body, link: "/estudiante" }).catch(() => null);
    n++;
  }
  return n;
}

export const CLUB_MOTIVO_MIN = 10;

/**
 * PROFE: suelta su sábado (hasta 72 h antes) explicando por qué. El motivo
 * queda en club_liberaciones (se ve en su ficha de admin) y el turno vuelve
 * a quedar libre para los demás.
 */
export async function releaseClubSesion(args: { sesionId: string; teacherId: string; motivo: string }): Promise<ClubActionResult> {
  const sb = supabaseAdmin();
  const motivo = args.motivo.trim();
  if (motivo.length < CLUB_MOTIVO_MIN) return { ok: false, error: "falta_motivo" };
  const sesion = await loadSesion(args.sesionId);
  if (!sesion || sesion.teacher_id !== args.teacherId) return { ok: false, error: "no_es_tuyo" };
  if (!canReleaseClub(new Date(), sesion.scheduled_at)) return { ok: false, error: "fuera_de_plazo" };
  const inscritos = (await countInscritos([sesion.id])).get(sesion.id) ?? 0;

  const { data: freed, error } = await sb.from("club_sesiones").update({ teacher_id: null, class_id: null, aviso_profes_at: null })
    .eq("id", sesion.id).eq("teacher_id", args.teacherId).select("id");
  if (error) return { ok: false, error: error.message };
  if ((freed ?? []).length !== 1) return { ok: false, error: "no_es_tuyo" };
  if (sesion.class_id) await removeClubClass(sesion.class_id);
  await syncClubChat(sesion.id);

  const { error: logErr } = await sb.from("club_liberaciones").insert({
    teacher_id: args.teacherId, sesion_id: sesion.id, scheduled_at: sesion.scheduled_at, motivo: motivo.slice(0, 1000), inscritos,
  });
  if (logErr) console.error("[club] no se pudo guardar el motivo:", logErr.message);
  // Los alumnos que ya habían confirmado dejan de ver ese sábado: se les avisa.
  await notifyInscritos(sesion.id, "Club de conversación: sábado sin profe",
    `El Club del ${fechaEs(sesion.scheduled_at)} se quedó sin profe por ahora. Si otro profe lo toma, tu asistencia sigue confirmada y te avisamos.`);

  const names = await teacherNames([args.teacherId]);
  await createAdminNotification({
    type: "club_turno_liberado", severity: "info",
    title: "Club del sábado: turno liberado",
    body: `${names.get(args.teacherId) ?? "Un profe"} soltó el Club del ${fechaEs(sesion.scheduled_at)}${inscritos > 0 ? ` (${inscritos} alumnos confirmados)` : ""}. Motivo: "${motivo.slice(0, 300)}". El turno quedó libre para los demás profes.`,
    action_url: "/admin/club", dedupeHours: false,
  }).catch(() => null);
  return { ok: true };
}

export type ClubTeacherRow = {
  sesionId: string;
  scheduledAt: string;
  estado: "libre" | "mio" | "tomado";
  teacherName: string | null;
  inscritos: number;
  classId: string | null;
  /** Chat de grupo del sábado (solo en los turnos del profe y si ya hay alguien apuntado). */
  chatId: string | null;
  canRelease: boolean;
};

/** Lo que ve el profe: los próximos sábados y quién tiene cada turno. */
export async function getClubForTeacher(teacherId: string, now = new Date()): Promise<ClubTeacherRow[]> {
  const sesiones = (await listUpcomingSesiones(now, CLUB_TEACHER_WEEKS))
    .filter(s => s.status === "abierta" && canJoinClub(now, s.scheduled_at));
  const [counts, names] = await Promise.all([
    countInscritos(sesiones.map(s => s.id)),
    teacherNames(sesiones.map(s => s.teacher_id).filter((x): x is string => Boolean(x))),
  ]);
  const chatIds = new Map<string, string | null>();
  for (const s of sesiones) if (s.teacher_id === teacherId) chatIds.set(s.id, await getClubChatId(s.id));
  return sesiones.map(s => {
    const mio = s.teacher_id === teacherId;
    return {
      sesionId: s.id,
      scheduledAt: s.scheduled_at,
      estado: !s.teacher_id ? "libre" : mio ? "mio" : "tomado",
      teacherName: s.teacher_id ? (names.get(s.teacher_id) ?? null) : null,
      inscritos: counts.get(s.id) ?? 0,
      classId: mio ? s.class_id : null,
      chatId: mio ? (chatIds.get(s.id) ?? null) : null,
      canRelease: mio && canReleaseClub(now, s.scheduled_at),
    };
  });
}

function fechaEs(iso: string): string {
  return new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export type ClubAdminRow = ClubSesion & { inscritos: number; teacherName: string | null; alumnos: string[] };

export async function getClubAdminRows(now = new Date(), limit = 6): Promise<ClubAdminRow[]> {
  const sesiones = await listUpcomingSesiones(now, limit);
  const [counts, names] = await Promise.all([
    countInscritos(sesiones.map(s => s.id)),
    teacherNames(sesiones.map(s => s.teacher_id).filter((x): x is string => Boolean(x))),
  ]);
  const alumnosBySesion = new Map<string, string[]>();
  if (sesiones.length) {
    const { data } = await supabaseAdmin().from("club_inscripciones")
      .select("sesion_id, students!inner(users!inner(full_name, email))")
      .in("sesion_id", sesiones.map(s => s.id)).limit(2000);
    for (const r of (data ?? []) as Array<{ sesion_id: string; students: unknown }>) {
      const st = (Array.isArray(r.students) ? r.students[0] : r.students) as { users: unknown } | undefined;
      const u = (Array.isArray(st?.users) ? (st?.users as unknown[])[0] : st?.users) as { full_name: string | null; email: string } | undefined;
      const list = alumnosBySesion.get(r.sesion_id) ?? [];
      list.push(u?.full_name ?? u?.email ?? "(sin nombre)");
      alumnosBySesion.set(r.sesion_id, list);
    }
  }
  return sesiones.map(s => ({
    ...s,
    inscritos: counts.get(s.id) ?? 0,
    teacherName: s.teacher_id ? (names.get(s.teacher_id) ?? null) : null,
    alumnos: (alumnosBySesion.get(s.id) ?? []).sort((a, b) => a.localeCompare(b, "es")),
  }));
}

export type ClubCronResult = { on: boolean; created: number; reminded: number; alerts: string[] };

/**
 * Cron diario. Con el club apagado no hace nada.
 *   - Mantiene creadas las sesiones de los próximos 8 sábados.
 *   - Sábado cercano sin profe: campana a todos los profes (una vez).
 *   - Jueves: recordatorio en la campana a los alumnos activos que aún
 *     no se han apuntado al sábado (una vez por sesión). Solo in-app.
 *   - Avisos al admin: más de 10 apuntados (abrir segundo grupo) y
 *     sesión sin profe a partir del jueves.
 */
export async function runClubCron(opts: { now?: Date; dryRun?: boolean } = {}): Promise<ClubCronResult> {
  const now = opts.now ?? new Date();
  const result: ClubCronResult = { on: false, created: 0, reminded: 0, alerts: [] };
  if (!(await isClubOn())) return result;
  result.on = true;
  const sb = supabaseAdmin();

  if (!opts.dryRun) result.created = await ensureUpcomingSesiones(now, CLUB_TEACHER_WEEKS);
  // Chats de grupo de los sábados: al día con inscripciones, profe y bajas.
  if (!opts.dryRun) {
    for (const s of await listUpcomingSesiones(now, CLUB_TEACHER_WEEKS)) await syncClubChat(s.id);
  }

  // Sábado a menos de 9 días sin profe: aviso (campana) a todos los
  // profes, una vez por sesión. Así el turno se cubre sin pasar por admin.
  const sinProfe = (await listUpcomingSesiones(now, 2)).filter(s =>
    s.status === "abierta" && !s.teacher_id && !s.aviso_profes_at
    && new Date(s.scheduled_at).getTime() - now.getTime() <= 9 * 24 * 3600_000
    && canJoinClub(now, s.scheduled_at));
  for (const s of sinProfe) {
    result.alerts.push(`profes:${s.scheduled_at.slice(0, 10)}`);
    if (opts.dryRun) continue;
    const { data: claimed } = await sb.from("club_sesiones").update({ aviso_profes_at: now.toISOString() })
      .eq("id", s.id).is("aviso_profes_at", null).select("id");
    if ((claimed ?? []).length !== 1) continue;
    const { data: profes } = await sb.from("teachers").select("user_id, users!inner(active)").eq("active", true).limit(500);
    for (const p of (profes ?? []) as Array<{ user_id: string; users: unknown }>) {
      const u = (Array.isArray(p.users) ? p.users[0] : p.users) as { active: boolean } | undefined;
      if (!u?.active) continue;
      await createNotification({
        user_id: p.user_id, type: "generic",
        title: "Club de conversación: sábado sin profe",
        body: `El ${fechaEs(s.scheduled_at)} todavía no tiene profe. Si puedes darlo, tómalo desde "Club del sábado".`,
        link: "/profesor/club",
      }).catch(() => null);
    }
  }

  const next = (await listUpcomingSesiones(now, 1)).find(s => s.status === "abierta");
  if (!next) return result;
  const msToStart = new Date(next.scheduled_at).getTime() - now.getTime();
  const inscritos = (await countInscritos([next.id])).get(next.id) ?? 0;
  const cuando = fechaEs(next.scheduled_at);

  // Aviso de cupo: una vez por sesión.
  if (inscritos > CLUB_SPLIT_THRESHOLD && !next.aviso_cupo_at) {
    result.alerts.push(`cupo:${inscritos}`);
    if (!opts.dryRun) {
      await createAdminNotification({
        type: "club_cupo", severity: "warning",
        title: `Club del sábado: ${inscritos} apuntados`,
        body: `El ${cuando} hay ${inscritos} alumnos apuntados. Con más de ${CLUB_SPLIT_THRESHOLD} conviene abrir un segundo grupo con otro profe.`,
        action_url: "/admin/club", dedupeHours: false,
      }).catch(() => null);
      await sb.from("club_sesiones").update({ aviso_cupo_at: now.toISOString() }).eq("id", next.id);
    }
  }

  // Dentro de las 72 h previas (jueves 16:00 → sábado 16:00).
  if (msToStart > 0 && msToStart <= 72 * 3600_000) {
    if (!next.teacher_id) {
      result.alerts.push("sin_profe");
      if (!opts.dryRun) {
        await createAdminNotification({
          type: "club_sin_profe", severity: "warning",
          title: "Club del sábado sin profe",
          body: `El ${cuando} aún no tiene profe. Sin profe los alumnos no ven ese sábado y no hay clase.`,
          action_url: "/admin/club", dedupeHours: 20,
        }).catch(() => null);
      }
    }

    if (next.teacher_id && !next.recordatorio_at) {
      const { data: students } = await sb.from("students")
        .select("id, user_id, acuerdo_cierre, users!inner(active, role)")
        .eq("subscription_status", "active").limit(2000);
      const { data: ya } = await sb.from("club_inscripciones").select("student_id").eq("sesion_id", next.id).limit(2000);
      const apuntados = new Set(((ya ?? []) as Array<{ student_id: string }>).map(r => r.student_id));
      const targets = ((students ?? []) as Array<{ id: string; user_id: string; acuerdo_cierre: boolean | null; users: unknown }>).filter(s => {
        const u = (Array.isArray(s.users) ? s.users[0] : s.users) as { active: boolean; role: string } | undefined;
        return u?.active && u.role === "student" && !s.acuerdo_cierre && !apuntados.has(s.id);
      });
      result.reminded = targets.length;
      if (!opts.dryRun) {
        // Guard ANTES de enviar: si el cron se repite, no duplica avisos.
        const { data: claimed } = await sb.from("club_sesiones").update({ recordatorio_at: now.toISOString() })
          .eq("id", next.id).is("recordatorio_at", null).select("id");
        if ((claimed ?? []).length === 1) {
          for (const s of targets) {
            await createNotification({
              user_id: s.user_id, type: "generic",
              title: "¿Vienes al Club de conversación?",
              body: `Este ${cuando}: clase grupal de conversación, incluida en tu plan. Confirma tu asistencia desde tu inicio.`,
              link: "/estudiante",
            }).catch(() => null);
          }
        } else {
          result.reminded = 0;
        }
      }
    }
  }
  return result;
}

export type ClubLiberacion = { id: string; scheduledAt: string; motivo: string; inscritos: number; createdAt: string };

/** Sábados del club que el profe soltó, con su motivo (ficha de admin). */
export async function getClubLiberaciones(teacherId: string, limit = 30): Promise<ClubLiberacion[]> {
  const { data } = await supabaseAdmin().from("club_liberaciones")
    .select("id, scheduled_at, motivo, inscritos, created_at")
    .eq("teacher_id", teacherId).order("created_at", { ascending: false }).limit(limit);
  return ((data ?? []) as Array<{ id: string; scheduled_at: string; motivo: string; inscritos: number; created_at: string }>)
    .map(r => ({ id: r.id, scheduledAt: r.scheduled_at, motivo: r.motivo, inscritos: r.inscritos, createdAt: r.created_at }));
}
