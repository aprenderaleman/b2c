import { requireRoleWithImpersonation } from "@/lib/rbac";
import { supabaseAdmin } from "@/lib/supabase";
import { getLeadTasks } from "@/lib/closer-cadence";
import { getGelfisNotes } from "@/lib/dashboard";
import { redirect } from "next/navigation";
import { CloserLeadDetail } from "@/components/closer/CloserLeadDetail";
import { getLastContacts, fmtLastContact } from "@/lib/contacts";
import { LeadContactsHistory } from "@/components/contacts/LeadContactsHistory";
import { GuionLlamada } from "@/components/closer/GuionLlamada";
import { auth } from "@/lib/auth";
import { getGuionTexto } from "@/lib/closer-guion-store";
import { canWorkLead, closerFirstNames, HOLD_MS, HOLD_DAYS } from "@/lib/closer-alias";

export const metadata = { title: "Lead · Closer" };

export default async function CloserLeadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireRoleWithImpersonation(["closer", "admin", "superadmin"], "closer");
  if (session.user.role !== "closer") redirect("/admin");
  const { id: leadId } = await params;
  const closerId = session.user.id;

  const sb = supabaseAdmin();

  const { data: lead } = await sb
    .from("leads")
    .select("id, name, email, whatsapp_normalized, status, estado_cierre, motivo_perdido, closer_id, fecha_asignacion_closer, created_at, meta, reserva_prioritaria, priority_deadline, deposit_intent_at, qualification_answers, landing_intent, source, language, german_level, goal, urgency, budget, messages_seen_count, current_followup_number, next_contact_date, gdpr_accepted, gdpr_accepted_at, trial_scheduled_at, trial_attended_at, trial_absent_at, sesion_plan_at")
    .eq("id", leadId)
    .single();

  if (!lead || !(await canWorkLead(closerId, lead.closer_id))) redirect("/closer/urgentes");
  // CRM Closer F2 (Gelfis 2026-11-25): además del funnel /sesion-plan,
  // el closer vuelve a recibir leads post-trial por rotación — la ficha
  // abre para cualquier lead asignado a él (antes exigía sesion_plan_at).

  const [tasks, timelineResult, accionesResult, gelfisNotes] = await Promise.all([
    getLeadTasks(leadId),
    sb
      .from("lead_timeline")
      .select("id, type, author, content, timestamp")
      .eq("lead_id", leadId)
      .order("timestamp", { ascending: false })
      .limit(50),
    sb
      .from("acciones_closer")
      .select("id, tipo, contenido, resultado, duracion_seg, created_at, closer_id")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(50),
    getGelfisNotes(leadId),
  ]);

  // lead_timeline usa la columna `timestamp`; el componente espera `created_at`
  const timeline = (timelineResult.data ?? []).map((r) => ({
    id: r.id as string,
    type: r.type as string,
    author: r.author as string,
    content: r.content as string,
    created_at: r.timestamp as string,
  }));
  // Cartera compartida (Gelfis 2026-12-12): la ficha muestra las acciones
  // de TODOS los closers sobre el lead, con su autor, y avisa si otro lo
  // lleva (última acción suya en los últimos HOLD_DAYS días).
  const accionesAll = (accionesResult.data ?? []) as Array<{
    id: string; tipo: string; contenido: string | null; resultado: string | null;
    duracion_seg: number | null; created_at: string; closer_id: string;
  }>;
  const nombres = await closerFirstNames([lead.closer_id as string, ...accionesAll.map((a) => a.closer_id)]);
  const acciones = accionesAll.map((a) => ({
    ...a,
    contenido: a.closer_id !== closerId && a.contenido
      ? `[${nombres.get(a.closer_id) ?? "Otro closer"}] ${a.contenido}`
      : a.closer_id !== closerId ? `[${nombres.get(a.closer_id) ?? "Otro closer"}]` : a.contenido,
  }));
  const ultimaAccion = accionesAll.find((a) => a.tipo !== "nota") ?? null;
  const llevaOtro = ultimaAccion && ultimaAccion.closer_id !== closerId
    && Date.now() - new Date(ultimaAccion.created_at).getTime() < HOLD_MS
    ? { nombre: nombres.get(ultimaAccion.closer_id) ?? "otro closer", at: ultimaAccion.created_at }
    : null;
  const duenoNombre = lead.closer_id !== closerId ? (nombres.get(lead.closer_id as string) ?? "otro closer") : null;

  // Notas unificadas: teacher_note (timeline) + notas de Gelfis + notas del closer
  const closerName = (session.user.name ?? "").trim().split(/\s+/)[0] || "Closer";
  const notes = [
    ...timeline
      .filter((t) => t.type === "teacher_note")
      .map((t) => ({ id: `tl-${t.id}`, author: t.author || "Profe", content: t.content, created_at: t.created_at })),
    ...gelfisNotes.map((n) => ({ id: `gn-${n.id}`, author: "Gelfis", content: n.note, created_at: n.created_at })),
    ...acciones
      .filter((a) => a.tipo === "nota" && a.contenido)
      .map((a) => ({ id: `ac-${a.id}`, author: a.closer_id === closerId ? closerName : (nombres.get(a.closer_id) ?? "Closer"), content: a.contenido as string, created_at: a.created_at as string })),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const leadTipo = tasks.find((t) => t.tipo === "tipo_a" || t.tipo === "tipo_b")?.tipo ?? null;

  const { data: ventaPendiente } = await sb
    .from("ventas")
    .select("id, pack_id, payment_type, estado")
    .eq("lead_id", leadId)
    .eq("estado", "pendiente")
    .maybeSingle();

  // Trial + teacher name (same pattern as admin)
  let activeTrial: { id: string; scheduled_at: string; short_code: string | null } | null = null;
  let teacherName: string | null = null;

  const { data: trialRows } = await sb
    .from("classes")
    .select("id, scheduled_at, short_code, status, teacher:teachers!classes_teacher_id_fkey!inner(users!inner(full_name, email))")
    .eq("lead_id", leadId)
    .eq("is_trial", true)
    .in("status", ["scheduled", "live", "completed"])
    .order("scheduled_at", { ascending: true });

  type TrialRow = {
    id: string;
    scheduled_at: string;
    short_code: string | null;
    status: string;
    teacher: { users: { full_name: string | null; email: string } | Array<{ full_name: string | null; email: string }> } |
             Array<{ users: { full_name: string | null; email: string } | Array<{ full_name: string | null; email: string }> }>;
  };
  const flat = <T,>(x: T | T[] | null | undefined): T | null =>
    !x ? null : Array.isArray(x) ? x[0] ?? null : x;

  if (trialRows && trialRows.length > 0) {
    const rows = trialRows as TrialRow[];
    const active = rows.find(c => c.status === "scheduled" || c.status === "live") ?? null;
    if (active) {
      activeTrial = { id: active.id, scheduled_at: active.scheduled_at, short_code: active.short_code };
    }
    // Los closers reciben leads DESPUÉS del trial (asistió/no asistió),
    // así que el profe se toma del trial más reciente sin importar status.
    const latest = active ?? rows[rows.length - 1];
    const tw = flat(latest.teacher);
    const u = tw ? flat(tw.users) : null;
    const name = (u?.full_name ?? u?.email ?? "").trim();
    if (name) teacherName = name.split(/\s+/)[0];
  }

  const lastContact = (await getLastContacts([lead.id])).get(lead.id) ?? null;

  // Guion de llamada (v1): por ahora solo lo ve el admin que hace de closer.
  const realRole = ((await auth())?.user as { role?: string } | undefined)?.role;
  const verGuion = realRole === "admin" || realRole === "superadmin";
  const guion = verGuion ? (await getGuionTexto()).texto : "";

  // Plan recomendado (CRM Closer F3, decisión D de Gelfis): la última
  // oferta enviada por el PROFE si existe; el funnel queda de respaldo
  // (lo resuelve el componente con lead.goal cuando esto es null).
  const { data: ofertaRow } = await sb
    .from("ofertas_enviadas")
    .select("meta, ritmo, tipo_pago, clases_totales, importe_cents, created_at")
    .eq("lead_id", leadId)
    .not("teacher_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const ofertaProfe = (ofertaRow ?? null) as {
    meta: string; ritmo: string | null; tipo_pago: string;
    clases_totales: number; importe_cents: number; created_at: string;
  } | null;

  return (
    <main className="space-y-5">
      {llevaOtro ? (
        <div className="rounded-xl border border-rose-300/60 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-100">
          🔒 <strong>{llevaOtro.nombre}</strong> contactó a este lead el{" "}
          {new Date(llevaOtro.at).toLocaleString("es-ES", { timeZone: "Europe/Berlin", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.
          {" "}Habla con {llevaOtro.nombre} antes de llamarlo. Queda libre a los {HOLD_DAYS} días sin contacto.
        </div>
      ) : duenoNombre ? (
        <div className="rounded-xl border border-sky-300/50 bg-sky-500/10 px-4 py-2.5 text-sm text-sky-100">
          Lead de <strong>{duenoNombre}</strong>, sin contacto de closer en los últimos {HOLD_DAYS} días. Si registras una llamada, queda a tu nombre.
        </div>
      ) : null}
      {/* Un solo botón de registro (Gelfis 2026-11-28): el "Registrar"
          del CRM (modal con nota obligatoria + hora, escribe en
          acciones_closer = atribución de comisión). El RegistrarContacto
          genérico iba a lead_contacts y NO contaba para la comisión. */}
      <div className="flex items-center justify-between gap-3 flex-wrap rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm">
        <span className="text-white/55">
          Último contacto: <strong className="text-white/90">{fmtLastContact(lastContact)}</strong>
        </span>
        {verGuion && <GuionLlamada texto={guion} puedeEditar leadNombre={lead.name as string | null} profe={teacherName} />}
      </div>
      <CloserLeadDetail
        lead={lead}
        tasks={tasks}
        ventaPendiente={ventaPendiente}
        notes={notes}
        acciones={(acciones as Array<{ id: string; tipo: string; contenido: string | null; resultado: string | null; created_at: string }>)}
        leadTipo={leadTipo}
        activeTrial={activeTrial}
        teacherName={teacherName}
        ofertaProfe={ofertaProfe}
        closerName={closerName}
      />
      <LeadContactsHistory leadId={lead.id} />
    </main>
  );
}
