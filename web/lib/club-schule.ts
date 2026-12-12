/**
 * Club de conversación desde SCHULE (2026-12-12): lo comparten
 * /api/internal/club/{sessions,enroll,sso-link} y el proveedor "club-sso"
 * de NextAuth. SCHULE manda el email del alumno (de su base de datos,
 * nunca del navegador) con X-Internal-Api-Key.
 */
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "./supabase";
import { isClubOn, listUpcomingSesiones, type ClubSesion } from "./club";
import { canJoinClub, canLeaveClub, clubCutoffIso } from "./club-rules";

export const SCHULE_SOURCE = "schule_habla";
/** El aula de una clase normal abre 15 min antes y cierra 5 min después. */
const AULA_OPENS_BEFORE_MS = 15 * 60_000;
const AULA_CLOSES_AFTER_MS = 5 * 60_000;
const SSO_TTL_MS = 90_000;

/** Misma comprobación que el resto de /api/internal/*. */
export function internalKeyOk(req: Request): "ok" | "not_configured" | "forbidden" {
  const expected = process.env.B2C_INTERNAL_API_KEY;
  if (!expected) return "not_configured";
  return req.headers.get("x-internal-api-key") === expected ? "ok" : "forbidden";
}

export type SchuleStudent = {
  userId: string;
  studentId: string;
  role: string;
  userActive: boolean;
  subscriptionActive: boolean;
  conversionSource: string | null;
};

/** Alumno por email (sin distinguir mayúsculas). null si no hay fila de alumno. */
export async function findStudentByEmail(email: string): Promise<SchuleStudent | null> {
  const { data } = await supabaseAdmin()
    .from("users")
    .select("id, role, active, students(id, subscription_status, conversion_source)")
    .ilike("email", email.trim().toLowerCase())
    .maybeSingle();
  if (!data) return null;
  type St = { id: string; subscription_status: string; conversion_source: string | null };
  const u = data as { id: string; role: string; active: boolean; students: St | St[] | null };
  const st = Array.isArray(u.students) ? u.students[0] ?? null : u.students;
  if (!st) return null;
  return {
    userId: u.id,
    studentId: st.id,
    role: u.role,
    userActive: u.active,
    subscriptionActive: st.subscription_status === "active",
    conversionSource: st.conversion_source,
  };
}

export type SchuleSessionView = {
  id: string;
  starts_at: string;
  duration_minutes: number;
  has_teacher: boolean;
  enrolled: boolean;
  can_join: boolean;
  can_leave: boolean;
  leave_deadline: string;
  joinable_now: boolean;
};

function aulaOpenNow(s: ClubSesion, now: Date): boolean {
  const start = new Date(s.scheduled_at).getTime();
  const end = start + s.duration_minutes * 60_000;
  return now.getTime() >= start - AULA_OPENS_BEFORE_MS && now.getTime() <= end + AULA_CLOSES_AFTER_MS;
}

/** Próximos sábados (máx. `limit`) vistos por el alumno, con las reglas de joinClub/leaveClub. */
export async function listSessionsForStudent(st: SchuleStudent, now = new Date(), limit = 4): Promise<SchuleSessionView[]> {
  if (st.role !== "student" || !st.userActive || !st.subscriptionActive) return [];
  const clubOn = await isClubOn();
  const sesiones = (await listUpcomingSesiones(now, limit + 2)).filter(s => s.status === "abierta").slice(0, limit);
  if (sesiones.length === 0) return [];
  const { data: mine } = await supabaseAdmin().from("club_inscripciones")
    .select("sesion_id").eq("student_id", st.studentId).in("sesion_id", sesiones.map(s => s.id));
  const enrolledSet = new Set(((mine ?? []) as Array<{ sesion_id: string }>).map(r => r.sesion_id));
  return sesiones.map(s => {
    const enrolled = enrolledSet.has(s.id);
    const hasTeacher = Boolean(s.teacher_id);
    return {
      id: s.id,
      starts_at: new Date(s.scheduled_at).toISOString(),
      duration_minutes: s.duration_minutes,
      has_teacher: hasTeacher,
      enrolled,
      can_join: clubOn && !enrolled && hasTeacher && canJoinClub(now, s.scheduled_at),
      can_leave: enrolled && canLeaveClub(now, s.scheduled_at),
      leave_deadline: clubCutoffIso(s.scheduled_at),
      joinable_now: enrolled && Boolean(s.class_id) && aulaOpenNow(s, now),
    };
  });
}

const sha256 = (t: string) => createHash("sha256").update(t).digest("hex");

/**
 * Token de un solo uso para entrar al aula sin contraseña. Solo para
 * alumnos creados por SCHULE y apuntados a esa sesión con clase real.
 */
export async function createClubSsoToken(st: SchuleStudent, sesionId: string): Promise<
  { ok: true; token: string; classId: string } | { ok: false; reason: string }
> {
  if (st.role !== "student") return { ok: false, reason: "not_student" };
  if (st.conversionSource !== SCHULE_SOURCE) return { ok: false, reason: "not_schule_student" };
  if (!st.userActive || !st.subscriptionActive) return { ok: false, reason: "inactive" };

  const sb = supabaseAdmin();
  const { data: ses } = await sb.from("club_sesiones").select("id, class_id, status").eq("id", sesionId).maybeSingle();
  const sesion = ses as { id: string; class_id: string | null; status: string } | null;
  if (!sesion || sesion.status !== "abierta" || !sesion.class_id) return { ok: false, reason: "no_class" };

  const { data: ins } = await sb.from("club_inscripciones").select("sesion_id")
    .eq("sesion_id", sesionId).eq("student_id", st.studentId).maybeSingle();
  if (!ins) return { ok: false, reason: "not_enrolled" };

  const token = randomBytes(32).toString("base64url");
  const { error } = await sb.from("club_sso_tokens").insert({
    token_hash: sha256(token),
    user_id: st.userId,
    sesion_id: sesionId,
    class_id: sesion.class_id,
    expires_at: new Date(Date.now() + SSO_TTL_MS).toISOString(),
  });
  if (error) return { ok: false, reason: "db_error" };
  // Limpieza oportunista de tokens viejos (no bloquea).
  void sb.from("club_sso_tokens").delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString());
  return { ok: true, token, classId: sesion.class_id };
}

/**
 * Consume el token (atómico: solo la primera llamada lo marca usado) y
 * devuelve el usuario para la sesión de NextAuth. Revalida que siga
 * siendo un alumno de SCHULE activo.
 */
export async function consumeClubSsoToken(token: string): Promise<
  { id: string; email: string; name: string | null; role: "student" } | null
> {
  if (!token || token.length < 20) return null;
  const sb = supabaseAdmin();
  const { data } = await sb.from("club_sso_tokens")
    .update({ used_at: new Date().toISOString() })
    .eq("token_hash", sha256(token))
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("user_id")
    .maybeSingle();
  const row = data as { user_id: string } | null;
  if (!row) return null;

  const { data: u } = await sb.from("users")
    .select("id, email, full_name, role, active, students(conversion_source, subscription_status)")
    .eq("id", row.user_id).maybeSingle();
  type St = { conversion_source: string | null; subscription_status: string };
  const user = u as { id: string; email: string; full_name: string | null; role: string; active: boolean; students: St | St[] | null } | null;
  const st = user ? (Array.isArray(user.students) ? user.students[0] ?? null : user.students) : null;
  if (!user || !user.active || user.role !== "student" || !st) return null;
  if (st.conversion_source !== SCHULE_SOURCE || st.subscription_status !== "active") return null;
  return { id: user.id, email: user.email, name: user.full_name, role: "student" };
}
