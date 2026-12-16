import { supabaseAdmin } from "./supabase";
import { hasNoGuarantee } from "./club-only";
import { createAdminNotification } from "./admin-notifications";
import { PAUSE_CLAUSE_SINCE, pausaAnulaGarantia } from "./terms";
import { estadoPorPausas, diasEntre, PAUSA_AVISO_DIAS, type Pausa } from "./pausas-rules";

/**
 * Registro de pausas (tabla student_pausas, migración 181). Las filas las
 * abre y cierra un trigger al cambiar students.subscription_status.
 * SOLO ADMIN (Gelfis 2026-12-16): no mostrar a profes ni estudiantes.
 */
export function hoyBerlin(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
}

const es = (d: string | null) => (d ?? "").split("-").reverse().join("/");
const COLS = "id, started_on, ended_on, por_academia";

export async function getPausasView(studentId: string) {
  const sb = supabaseAdmin();
  const [{ data: st }, { data: rows, error }, sinGarantia] = await Promise.all([
    sb.from("students").select("converted_at, subscription_status").eq("id", studentId).maybeSingle(),
    sb.from("student_pausas").select(COLS).eq("student_id", studentId).order("started_on", { ascending: false }),
    hasNoGuarantee(studentId).catch(() => false),
  ]);
  if (error || !st) return null;
  const s = st as { converted_at: string | null; subscription_status: string };
  const pausas = (rows ?? []) as Pausa[];
  const hoy = hoyBerlin();
  return {
    hoy, pausas, sinGarantia,
    enPausa: s.subscription_status === "paused",
    ...estadoPorPausas({ conClausula: pausaAnulaGarantia(s.converted_at), pausas, hoy }),
  };
}

/** Un solo aviso por clave (aunque ya se haya leído). */
async function avisarUnaVez(clave: string, studentId: string, title: string, body: string, severity: "info" | "warning"): Promise<boolean> {
  const { data } = await supabaseAdmin().from("admin_notifications").select("id")
    .eq("type", "garantia_pausa").eq("metadata->>clave", clave).limit(1);
  if (data && data.length > 0) return false;
  const n = await createAdminNotification({
    type: "garantia_pausa", severity, title, body,
    action_url: `/admin/estudiantes/${studentId}`, metadata: { clave, student_id: studentId }, dedupeHours: false,
  });
  return !!n;
}

/**
 * Revisión diaria (cron garantia-nivel), solo inscritos con la cláusula:
 *   - pausa registrada: aviso una semana antes del mes y al cumplirse;
 *   - sin pausa registrada pero sin clases desde hace PAUSA_AVISO_DIAS y
 *     nada agendado: aviso para que el admin la registre si lo es.
 * Solo campana del admin; no escribe a nadie más.
 */
export async function revisarPausas(): Promise<number> {
  if (!PAUSE_CLAUSE_SINCE) return 0;
  const sb = supabaseAdmin();
  const hoy = hoyBerlin();
  const { data, error } = await sb.from("students")
    .select("id, converted_at, subscription_status, users!inner(full_name, email, active)")
    .in("subscription_status", ["active", "paused"]).eq("users.active", true)
    .gte("converted_at", PAUSE_CLAUSE_SINCE);
  if (error) throw new Error(error.message);

  let avisos = 0;
  for (const s of (data ?? []) as unknown as Array<{ id: string; converted_at: string; subscription_status: string; users: unknown }>) {
    const u = (Array.isArray(s.users) ? s.users[0] : s.users) as { full_name: string | null; email: string };
    const nombre = u.full_name ?? u.email;
    const v = await getPausasView(s.id);
    if (!v || v.sinGarantia || v.estado === "sin_clausula") continue;

    if (v.estado === "perdida" && v.pausa) {
      if (await avisarUnaVez(`perdida:${v.pausa.id}`, s.id, `${nombre} perdió la Garantía de Nivel`,
        `Su pausa llegó a un mes el ${es(v.limite)}. Si la causó la academia, márcalo en su ficha y no contará.`, "warning")) avisos++;
      continue;
    }
    if (v.estado === "en_pausa" && v.pausa) {
      if (v.dias >= PAUSA_AVISO_DIAS && await avisarUnaVez(`aviso:${v.pausa.id}`, s.id, `${nombre} está a punto de perder la Garantía de Nivel`,
        `Lleva ${v.dias} días en pausa. La pierde el ${es(v.limite)} si no vuelve a clase antes.`, "warning")) avisos++;
      continue;
    }
    if (s.subscription_status !== "active") continue;

    const { data: cls } = await sb.from("class_participants")
      .select("classes!inner(status, scheduled_at)").eq("student_id", s.id).in("classes.status", ["completed", "scheduled"]);
    const clases = ((cls ?? []) as unknown as Array<{ classes: { status: string; scheduled_at: string } | { status: string; scheduled_at: string }[] }>)
      .map(c => (Array.isArray(c.classes) ? c.classes[0] : c.classes));
    if (clases.some(c => c.status === "scheduled" && new Date(c.scheduled_at) > new Date())) continue;
    const ultima = clases.filter(c => c.status === "completed").map(c => c.scheduled_at.slice(0, 10)).sort().pop();
    if (!ultima) continue;
    // Una pausa ya registrada (cerrada) después de esa clase explica el hueco.
    if (v.pausas.some(p => (p.ended_on ?? hoy) > ultima && diasEntre(p.ended_on ?? hoy, hoy) < PAUSA_AVISO_DIAS)) continue;
    const dias = diasEntre(ultima, hoy);
    if (dias >= PAUSA_AVISO_DIAS && await avisarUnaVez(`hueco:${s.id}:${ultima}`, s.id, `${nombre} lleva ${dias} días sin clase y sin pausa registrada`,
      `Última clase: ${es(ultima)}. Si está en pausa, regístrala en su ficha: a los 30 días pierde la Garantía de Nivel.`, "info")) avisos++;
  }
  return avisos;
}
