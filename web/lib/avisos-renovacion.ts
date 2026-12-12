import { supabaseAdmin } from "./supabase";

/**
 * Avisos de renovación para el profe (Gelfis 2026-12-12): cuando a un
 * estudiante le quedan 10 (y 5) clases o menos, su profe ve un aviso pequeño
 * en su lista de estudiantes, en la ficha y en la pantalla de la clase hasta que confirma con un clic que habló con el
 * estudiante de sus próximos pasos y le mostró los planes actuales.
 * Tabla avisos_renovacion_profe (migración 177).
 */
export type AvisoRenovacion = {
  id: string;
  studentId: string;
  studentName: string;
  restantes: number;
  total: number;
};

/** Crea el aviso (una vez por estudiante e hito). Best-effort. */
export async function crearAvisoRenovacion(input: {
  teacherUserId: string; studentId: string; hito: number; restantes: number; total: number;
}): Promise<void> {
  const sb = supabaseAdmin();
  const { error } = await sb.from("avisos_renovacion_profe").upsert({
    teacher_user_id: input.teacherUserId, student_id: input.studentId,
    hito: input.hito, restantes: input.restantes, total: input.total,
  }, { onConflict: "student_id,hito", ignoreDuplicates: true });
  if (error) console.error("[avisos-renovacion] insert failed:", error.message);
}

/** Avisos sin confirmar del profe, con el saldo actual del estudiante. */
export async function avisosPendientes(teacherUserId: string): Promise<AvisoRenovacion[]> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("avisos_renovacion_profe")
    .select("id, student_id, restantes, total, created_at, students!inner(classes_remaining, clases_totales, subscription_status, users!inner(full_name, active))")
    .eq("teacher_user_id", teacherUserId)
    .is("confirmed_at", null)
    .order("created_at", { ascending: true });
  if (error) return [];
  const first = <T,>(v: T | T[]): T => (Array.isArray(v) ? v[0] : v);
  const out: AvisoRenovacion[] = [];
  const seen = new Set<string>();
  for (const r of (data ?? []) as unknown as Array<{ id: string; student_id: string; restantes: number; total: number;
    students: { classes_remaining: number | null; clases_totales: number | null; subscription_status: string | null; users: { full_name: string | null; active: boolean } | Array<{ full_name: string | null; active: boolean }> } | Array<never> }>) {
    const s = first(r.students as never) as { classes_remaining: number | null; clases_totales: number | null; users: { full_name: string | null; active: boolean } | Array<{ full_name: string | null; active: boolean }> };
    const u = first(s.users);
    // Estudiante ya dado de baja: el aviso deja de tener sentido.
    if (!u?.active) continue;
    const name = u.full_name ?? "Tu estudiante";
    // Un solo aviso por estudiante aunque tenga pendientes el de 10 y el de 5.
    if (seen.has(r.student_id)) continue;
    seen.add(r.student_id);
    out.push({ id: r.id, studentId: r.student_id, studentName: name, restantes: Number(s.classes_remaining ?? r.restantes), total: Number(s.clases_totales ?? r.total) });
  }
  return out;
}

/** Avisos pendientes del profe indexados por estudiante. */
export async function avisosPorEstudiante(teacherUserId: string): Promise<Map<string, AvisoRenovacion>> {
  return new Map((await avisosPendientes(teacherUserId)).map(a => [a.studentId, a]));
}

/** El profe confirma que ya habló con el estudiante. Cierra todos los avisos de ese estudiante. */
export async function confirmarAviso(id: string, teacherUserId: string): Promise<boolean> {
  const sb = supabaseAdmin();
  const { data: row } = await sb.from("avisos_renovacion_profe")
    .select("id, student_id").eq("id", id).eq("teacher_user_id", teacherUserId).maybeSingle();
  if (!row) return false;
  const studentId = (row as { student_id: string }).student_id;
  const { error } = await sb.from("avisos_renovacion_profe")
    .update({ confirmed_at: new Date().toISOString() })
    .eq("teacher_user_id", teacherUserId).eq("student_id", studentId).is("confirmed_at", null);
  if (error) return false;
  // Queda constancia en la ficha del estudiante (visible para admin).
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  await sb.from("admin_notes").insert({
    target_type: "student", target_id: studentId, author_id: teacherUserId,
    content: `[${hoy}] RENOVACIÓN: su profe confirmó que habló con el estudiante de sus próximos pasos y le mostró los planes actuales.`,
  });
  return true;
}
