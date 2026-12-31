/**
 * Popup de Año Nuevo 2027 para estudiantes (Gelfis 2026-12-31).
 *
 * - Se enciende con system_config.ny2027_popup = 'on' (sin deploy).
 * - Cada estudiante lo ve UNA sola vez: al mostrarse se guarda
 *   students.onboarding.ny2027_popup = <timestamp>.
 * - Ventana: hasta el 31/1/2027 (Berlín), para que también lo vean
 *   quienes entren más tarde en enero.
 * - La reseña va a student_year_reviews (campaign 'ny2027').
 * - Profes (mig 186): interruptor propio ny2027_popup_teachers, "visto" en
 *   teachers.onboarding.ny2027_popup y opinión con audience='teacher'.
 */
import { supabaseAdmin } from "./supabase";

export const NY_CAMPAIGN = "ny2027";
export const NY_FLAG_KEY = "ny2027_popup";
export const NY_FLAG_TEACHERS_KEY = "ny2027_popup_teachers";
export const NY_SEEN_KEY = "ny2027_popup";
export const NY_END = Date.parse("2027-01-31T23:00:00Z"); // 1/2/2027 00:00 Berlín
export const NY_MAX_AUDIO_SECONDS = 120;
export const NY_MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export async function nyPopupEnabled(audience: "student" | "teacher" = "student"): Promise<boolean> {
  if (Date.now() >= NY_END) return false;
  const { data } = await supabaseAdmin()
    .from("system_config").select("value")
    .eq("key", audience === "teacher" ? NY_FLAG_TEACHERS_KEY : NY_FLAG_KEY).maybeSingle();
  return (data as { value?: string } | null)?.value === "on";
}

export type NyStudentContext = {
  studentId:   string;
  userId:      string;
  firstName:   string;
  teacherId:   string | null;
  teacherName: string | null;   // nombre de pila del profe; null si no tiene profe real
  seenAt:      string | null;
  active:      boolean;
};

const firstName = (full: string | null | undefined) =>
  (full ?? "").trim().split(/\s+/)[0] ?? "";

export async function nyStudentContext(userId: string): Promise<NyStudentContext | null> {
  const sb = supabaseAdmin();
  const { data: st } = await sb
    .from("students")
    .select("id, onboarding, subscription_status, users!inner(full_name, active)")
    .eq("user_id", userId)
    .maybeSingle();
  if (!st) return null;
  type Row = {
    id: string;
    onboarding: Record<string, unknown> | null;
    subscription_status: string | null;
    users: { full_name: string | null; active: boolean } | Array<{ full_name: string | null; active: boolean }>;
  };
  const s = st as unknown as Row;
  const u = Array.isArray(s.users) ? s.users[0] : s.users;

  // Profe actual: el de su grupo activo, solo si es un profe de verdad
  // (no Gelfis/admin, que figura como profe en conversiones de sus trials).
  let teacherId: string | null = null;
  let teacherName: string | null = null;
  const { data: groups } = await sb
    .from("student_group_members")
    .select("student_groups!inner(active, teacher_id, teachers(users(full_name, role)))")
    .eq("student_id", s.id);
  type G = { student_groups: { active: boolean; teacher_id: string | null; teachers: unknown } | Array<{ active: boolean; teacher_id: string | null; teachers: unknown }> };
  for (const g of (groups ?? []) as unknown as G[]) {
    const sg = Array.isArray(g.student_groups) ? g.student_groups[0] : g.student_groups;
    if (!sg?.active || !sg.teacher_id) continue;
    const t = (Array.isArray(sg.teachers) ? sg.teachers[0] : sg.teachers) as { users: unknown } | null;
    const tu = (Array.isArray(t?.users) ? t?.users[0] : t?.users) as { full_name: string | null; role: string } | null;
    if (!tu || tu.role !== "teacher") continue;
    teacherId = sg.teacher_id;
    teacherName = firstName(tu.full_name) || null;
    break;
  }

  const seen = s.onboarding?.[NY_SEEN_KEY];
  return {
    studentId: s.id,
    userId,
    firstName: firstName(u?.full_name),
    teacherId,
    teacherName,
    seenAt: typeof seen === "string" ? seen : null,
    active: Boolean(u?.active) && s.subscription_status !== "cancelled" && s.subscription_status !== "expired",
  };
}

/** Marca el popup como visto (idempotente: conserva la primera fecha). */
export async function nyMarkSeen(studentId: string): Promise<void> {
  const sb = supabaseAdmin();
  const { data } = await sb.from("students").select("onboarding").eq("id", studentId).maybeSingle();
  const ob = ((data as { onboarding: Record<string, unknown> | null } | null)?.onboarding) ?? {};
  if (ob[NY_SEEN_KEY]) return;
  await sb.from("students")
    .update({ onboarding: { ...ob, [NY_SEEN_KEY]: new Date().toISOString() } })
    .eq("id", studentId);
}

// ── Profes ─────────────────────────────────────────────────────────────

export type NyTeacherContext = {
  teacherId: string;
  firstName: string;
  seenAt:    string | null;
  active:    boolean;
};

/** Cuenta de prueba (Julia Berger): nunca ve el popup. */
const TEST_TEACHER_EMAILS = new Set(["profe-demo-video@test.invalid"]);

export async function nyTeacherContext(userId: string): Promise<NyTeacherContext | null> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from("teachers")
    .select("id, active, onboarding, users!inner(full_name, active, role, email)")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return null;
  type Row = {
    id: string; active: boolean; onboarding: Record<string, unknown> | null;
    users: { full_name: string | null; active: boolean; role: string; email: string }
         | Array<{ full_name: string | null; active: boolean; role: string; email: string }>;
  };
  const t = data as unknown as Row;
  const u = Array.isArray(t.users) ? t.users[0] : t.users;

  const seen = t.onboarding?.[NY_SEEN_KEY];
  return {
    teacherId: t.id,
    firstName: firstName(u?.full_name),
    seenAt: typeof seen === "string" ? seen : null,
    active: Boolean(u?.active) && t.active && u?.role === "teacher" && !TEST_TEACHER_EMAILS.has((u?.email ?? "").toLowerCase()),
  };
}

export async function nyMarkSeenTeacher(teacherId: string): Promise<void> {
  const sb = supabaseAdmin();
  const { data } = await sb.from("teachers").select("onboarding").eq("id", teacherId).maybeSingle();
  const ob = ((data as { onboarding: Record<string, unknown> | null } | null)?.onboarding) ?? {};
  if (ob[NY_SEEN_KEY]) return;
  await sb.from("teachers")
    .update({ onboarding: { ...ob, [NY_SEEN_KEY]: new Date().toISOString() } })
    .eq("id", teacherId);
}
