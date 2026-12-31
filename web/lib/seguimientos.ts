/**
 * Seguimientos de leads agendados por profes y admin (Gelfis 2026-12-31,
 * migración 184). Botón "Agendar seguimiento" en Clases de prueba → Ver
 * Lead y en la ficha del lead.
 *
 *  - El seguimiento es de quien lo agenda (user_id). Si esa persona tiene
 *    perfil de profe, sale en su calendario y ocupa 15 min de su agenda
 *    de trials.
 *  - La plataforma lo recuerda (campana + correo): 30 min antes, en el
 *    resumen de las 8:00 de Berlín y al día siguiente si sigue pendiente.
 *  - NO envía nada al lead: solo le recuerda a quien lo agendó.
 */

import { supabaseAdmin } from "./supabase";
import { createNotification } from "./notifications";
import { registerContact, type ContactActor } from "./contacts";

export const SEGUIMIENTO_MINUTES = 15;
export const SEGUIMIENTO_RESULTADOS = ["inscrito", "pensando", "no_interesado", "no_contesto"] as const;
export type SeguimientoResultado = (typeof SEGUIMIENTO_RESULTADOS)[number];

export const RESULTADO_LABEL: Record<SeguimientoResultado, string> = {
  inscrito:      "Se inscribe",
  pensando:      "Lo está pensando",
  no_interesado: "No le interesa",
  no_contesto:   "No contestó",
};

export type SeguimientoRow = {
  id:           string;
  leadId:       string;
  leadName:     string | null;
  leadWhatsapp: string | null;
  userId:       string;
  ownerName:    string | null;
  scheduledAt:  string;
  note:         string | null;
};

const BERLIN = "Europe/Berlin";
const PLATFORM_URL = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");

export function fmtBerlin(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
    timeZone: BERLIN,
  });
}
function berlinYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN }).format(d);
}
function berlinHour(d: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: BERLIN, hour: "2-digit", hour12: false }).format(d));
}
function berlinHm(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: BERLIN });
}

/** Valida la fecha de un seguimiento: futura y a menos de 90 días. */
export function validarFechaSeguimiento(iso: string, now = Date.now()): "ok" | "invalida" | "pasada" | "muy_lejos" {
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "invalida";
  if (t < now - 5 * 60_000) return "pasada";
  if (t > now + 90 * 24 * 3_600_000) return "muy_lejos";
  return "ok";
}

// ── Google Calendar (best-effort) ─────────────────────────────────────

async function crearEventoCalendario(a: {
  teacherId: string | null; ownerEmail: string | null;
  leadName: string; startIso: string; note: string | null; leadWhatsapp: string | null; leadId: string;
}): Promise<{ id: string; kind: "teacher" | "admin" } | null> {
  const summary = `📞 Seguimiento — ${a.leadName}`;
  const description = [
    a.note ? `Nota: ${a.note}` : null,
    a.leadWhatsapp ? `WhatsApp: https://wa.me/${a.leadWhatsapp.replace(/[^\d]/g, "")}` : null,
    `${PLATFORM_URL}/profesor/leads/${a.leadId}`,
  ].filter(Boolean).join("\n");
  try {
    if (a.teacherId) {
      const { getConnectedTeacherIds, createTeacherClassEvent } = await import("./google-calendar-oauth");
      const connected = await getConnectedTeacherIds([a.teacherId]);
      if (connected.length > 0) {
        const ev = await createTeacherClassEvent(a.teacherId, {
          summary, startIso: a.startIso, durationMinutes: SEGUIMIENTO_MINUTES, description,
        });
        return ev ? { id: ev.eventId, kind: "teacher" } : null;
      }
    }
    // Calendario de la academia (el de Gelfis): solo para su propia cuenta.
    const gcalEmail = (process.env.GOOGLE_CALENDAR_ID ?? "").toLowerCase();
    if (gcalEmail && a.ownerEmail && a.ownerEmail.toLowerCase() === gcalEmail) {
      const { createClassEvent } = await import("./google-calendar");
      const ev = await createClassEvent({
        summary, startIso: a.startIso, durationMinutes: SEGUIMIENTO_MINUTES, description,
      });
      return ev ? { id: ev.eventId, kind: "admin" } : null;
    }
  } catch (e) {
    console.error("[seguimientos] gcal create failed (non-fatal):", e instanceof Error ? e.message : e);
  }
  return null;
}

async function borrarEventoCalendario(seg: { teacher_id: string | null; gcal_event_id: string | null; gcal_kind: string | null }) {
  if (!seg.gcal_event_id) return;
  try {
    if (seg.gcal_kind === "teacher" && seg.teacher_id) {
      const { deleteTeacherCalendarEvent } = await import("./google-calendar-oauth");
      await deleteTeacherCalendarEvent(seg.teacher_id, seg.gcal_event_id);
    } else if (seg.gcal_kind === "admin") {
      const { deleteTrialEvent } = await import("./google-calendar");
      await deleteTrialEvent(seg.gcal_event_id);
    }
  } catch (e) {
    console.error("[seguimientos] gcal delete failed (non-fatal):", e instanceof Error ? e.message : e);
  }
}

// ── Crear / actualizar ────────────────────────────────────────────────

export async function crearSeguimiento(a: {
  leadId: string; userId: string; scheduledAt: string; note?: string | null; actor: ContactActor;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const v = validarFechaSeguimiento(a.scheduledAt);
  if (v !== "ok") return { ok: false, error: `fecha_${v}` };

  const sb = supabaseAdmin();
  const [{ data: lead }, { data: owner }, { data: teacher }] = await Promise.all([
    sb.from("leads").select("id, name, whatsapp_normalized").eq("id", a.leadId).maybeSingle(),
    sb.from("users").select("email").eq("id", a.userId).maybeSingle(),
    sb.from("teachers").select("id").eq("user_id", a.userId).maybeSingle(),
  ]);
  if (!lead) return { ok: false, error: "lead_not_found" };

  const scheduledAt = new Date(a.scheduledAt).toISOString();
  const note = a.note?.trim() || null;
  const teacherId = (teacher as { id: string } | null)?.id ?? null;

  const { data: row, error } = await sb.from("lead_seguimientos").insert({
    lead_id: a.leadId, user_id: a.userId, teacher_id: teacherId, scheduled_at: scheduledAt, note,
  }).select("id").single();
  if (error || !row) {
    console.error("[seguimientos] insert failed:", error?.message);
    return { ok: false, error: "db_error" };
  }
  const id = (row as { id: string }).id;

  const leadName = ((lead as { name: string | null }).name ?? "Lead").trim();
  const ev = await crearEventoCalendario({
    teacherId, ownerEmail: (owner as { email: string | null } | null)?.email ?? null,
    leadName, startIso: scheduledAt, note,
    leadWhatsapp: (lead as { whatsapp_normalized: string | null }).whatsapp_normalized, leadId: a.leadId,
  });
  if (ev) await sb.from("lead_seguimientos").update({ gcal_event_id: ev.id, gcal_kind: ev.kind }).eq("id", id);

  await registerContact({
    leadId: a.leadId, actor: a.actor, actionType: "seguimiento_pactado", channel: "otro",
    note: `Seguimiento agendado para el ${fmtBerlin(scheduledAt)} (Berlín).${note ? ` ${note}` : ""}`,
    eventId: `seguimiento:${id}:creado`,
  }).catch(() => null);

  return { ok: true, id };
}

export async function cerrarSeguimiento(a: {
  id: string; resultado: SeguimientoResultado; nota?: string | null; actor: ContactActor;
}): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  const { data: seg } = await sb.from("lead_seguimientos")
    .select("id, lead_id, status, teacher_id, gcal_event_id, gcal_kind").eq("id", a.id).maybeSingle();
  if (!seg) return { ok: false, error: "not_found" };
  const s = seg as { id: string; lead_id: string; status: string; teacher_id: string | null; gcal_event_id: string | null; gcal_kind: string | null };
  if (s.status !== "pendiente") return { ok: true };

  const nota = a.nota?.trim() || null;
  const { error } = await sb.from("lead_seguimientos").update({
    status: "hecho", resultado: a.resultado, resultado_nota: nota,
    done_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", a.id).eq("status", "pendiente");
  if (error) return { ok: false, error: "db_error" };

  await registerContact({
    leadId: s.lead_id, actor: a.actor,
    actionType: a.resultado === "no_contesto" ? "no_contesto" : "nota_libre",
    channel: "otro",
    note: `Seguimiento: ${RESULTADO_LABEL[a.resultado].toLowerCase()}.${nota ? ` ${nota}` : ""}`,
    eventId: `seguimiento:${a.id}:hecho`,
  }).catch(() => null);
  return { ok: true };
}

export async function reagendarSeguimiento(id: string, scheduledAt: string): Promise<{ ok: boolean; error?: string }> {
  const v = validarFechaSeguimiento(scheduledAt);
  if (v !== "ok") return { ok: false, error: `fecha_${v}` };
  const sb = supabaseAdmin();
  const { data: seg } = await sb.from("lead_seguimientos")
    .select("id, status, teacher_id, gcal_event_id, gcal_kind").eq("id", id).maybeSingle();
  if (!seg) return { ok: false, error: "not_found" };
  const s = seg as { status: string; teacher_id: string | null; gcal_event_id: string | null; gcal_kind: string | null };
  if (s.status !== "pendiente") return { ok: false, error: "ya_cerrado" };
  const iso = new Date(scheduledAt).toISOString();

  if (s.gcal_event_id) {
    try {
      if (s.gcal_kind === "teacher" && s.teacher_id) {
        const { patchTeacherCalendarEvent } = await import("./google-calendar-oauth");
        await patchTeacherCalendarEvent(s.teacher_id, s.gcal_event_id, iso, SEGUIMIENTO_MINUTES);
      } else if (s.gcal_kind === "admin") {
        const { patchTrialEvent } = await import("./google-calendar");
        await patchTrialEvent(s.gcal_event_id, iso, SEGUIMIENTO_MINUTES);
      }
    } catch (e) {
      console.error("[seguimientos] gcal patch failed (non-fatal):", e instanceof Error ? e.message : e);
    }
  }
  const { error } = await sb.from("lead_seguimientos").update({
    scheduled_at: iso, reminded_at: null, overdue_notified_at: null, updated_at: new Date().toISOString(),
  }).eq("id", id);
  return error ? { ok: false, error: "db_error" } : { ok: true };
}

export async function cancelarSeguimiento(id: string): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  const { data: seg } = await sb.from("lead_seguimientos")
    .select("id, status, teacher_id, gcal_event_id, gcal_kind").eq("id", id).maybeSingle();
  if (!seg) return { ok: false, error: "not_found" };
  const s = seg as { status: string; teacher_id: string | null; gcal_event_id: string | null; gcal_kind: string | null };
  if (s.status !== "pendiente") return { ok: true };
  await borrarEventoCalendario(s);
  const { error } = await sb.from("lead_seguimientos").update({
    status: "cancelado", updated_at: new Date().toISOString(),
  }).eq("id", id);
  return error ? { ok: false, error: "db_error" } : { ok: true };
}

// ── Lectura ───────────────────────────────────────────────────────────

type RawSeg = {
  id: string; lead_id: string; user_id: string; scheduled_at: string; note: string | null;
  leads: { name: string | null; whatsapp_normalized: string | null; status: string | null } |
         Array<{ name: string | null; whatsapp_normalized: string | null; status: string | null }> | null;
  users: { full_name: string | null } | Array<{ full_name: string | null }> | null;
};
const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));

/** Pendientes de un usuario, o de todos si userId es null (vista admin). */
export async function listSeguimientosPendientes(userId: string | null): Promise<SeguimientoRow[]> {
  const sb = supabaseAdmin();
  let q = sb.from("lead_seguimientos")
    .select("id, lead_id, user_id, scheduled_at, note, leads!inner(name, whatsapp_normalized, status), users!inner(full_name)")
    .eq("status", "pendiente")
    .order("scheduled_at", { ascending: true })
    .limit(300);
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (error) {
    // Migración 184 sin aplicar → la pantalla carga igual, sin la lista.
    if (!/does not exist|42P01|schema cache/i.test(error.message)) console.error("[seguimientos] list failed:", error.message);
    return [];
  }
  return ((data ?? []) as unknown as RawSeg[])
    .filter(r => one(r.leads)?.status !== "converted")
    .map(r => ({
      id: r.id, leadId: r.lead_id, userId: r.user_id, scheduledAt: r.scheduled_at, note: r.note,
      leadName: one(r.leads)?.name ?? null, leadWhatsapp: one(r.leads)?.whatsapp_normalized ?? null,
      ownerName: one(r.users)?.full_name ?? null,
    }));
}

// ── Recordatorios (los llama el cron class-reminders, cada 10 min) ────

function emailHtml(titulo: string, lineas: string[], url: string): { html: string; text: string } {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#0f172a;line-height:1.5">
<h2 style="font-size:18px;margin:0 0 12px">${esc(titulo)}</h2>
${lineas.map(l => `<p style="margin:0 0 8px">${esc(l)}</p>`).join("\n")}
<p style="margin:16px 0 0"><a href="${url}" style="background:#f97316;color:#fff;text-decoration:none;padding:10px 16px;border-radius:999px;font-weight:bold;display:inline-block">Abrir mis seguimientos</a></p>
<p style="margin:16px 0 0;color:#64748b;font-size:12px">Aprender-Aleman.de · Las horas son de Berlín.</p>
</div>`;
  return { html, text: `${titulo}\n\n${lineas.join("\n")}\n\n${url}` };
}

export type ReminderStats = { pre: number; vencidos: number; manana: number; cerrados: number };

export async function runSeguimientoReminders(now = new Date()): Promise<ReminderStats> {
  const sb = supabaseAdmin();
  const stats: ReminderStats = { pre: 0, vencidos: 0, manana: 0, cerrados: 0 };

  const { data, error } = await sb.from("lead_seguimientos")
    .select("id, lead_id, user_id, scheduled_at, note, reminded_at, overdue_notified_at, teacher_id, gcal_event_id, gcal_kind, leads!inner(name, status), users!inner(email, full_name, role, active, notifications_opt_out)")
    .eq("status", "pendiente")
    .lte("scheduled_at", new Date(now.getTime() + 24 * 3_600_000).toISOString())
    .limit(500);
  if (error || !data) return stats;

  type Row = {
    id: string; lead_id: string; user_id: string; scheduled_at: string; note: string | null;
    reminded_at: string | null; overdue_notified_at: string | null;
    teacher_id: string | null; gcal_event_id: string | null; gcal_kind: string | null;
    leads: { name: string | null; status: string | null } | Array<{ name: string | null; status: string | null }>;
    users: { email: string | null; full_name: string | null; role: string; active: boolean | null; notifications_opt_out: boolean | null } |
           Array<{ email: string | null; full_name: string | null; role: string; active: boolean | null; notifications_opt_out: boolean | null }>;
  };
  const rows = data as unknown as Row[];
  const { sendRaw } = await import("./email/send");
  const linkOf = (role: string) => (role === "teacher" ? "/profesor/clasedeprueba" : "/admin/clasedeprueba");
  const nowMs = now.getTime();
  const vivos: Row[] = [];

  for (const r of rows) {
    const lead = one(r.leads); const u = one(r.users);
    // El lead ya se inscribió o el dueño ya no está activo → se cierra solo.
    if (lead?.status === "converted" || u?.active === false) {
      await borrarEventoCalendario(r);
      await sb.from("lead_seguimientos").update({ status: "cancelado", updated_at: now.toISOString() }).eq("id", r.id).eq("status", "pendiente");
      stats.cerrados++;
      continue;
    }
    vivos.push(r);
    if (!u) continue;
    const t = new Date(r.scheduled_at).getTime();
    const leadName = (lead?.name ?? "tu lead").trim();
    const link = linkOf(u.role);

    // 1) Aviso previo: desde 35 min antes hasta 30 min después de la hora.
    if (!r.reminded_at && t - nowMs <= 35 * 60_000 && nowMs - t <= 30 * 60_000) {
      const { data: claimed } = await sb.from("lead_seguimientos")
        .update({ reminded_at: now.toISOString() }).eq("id", r.id).is("reminded_at", null).select("id");
      if ((claimed ?? []).length > 0) {
        const titulo = `Seguimiento con ${leadName} a las ${berlinHm(r.scheduled_at)}`;
        await createNotification({ user_id: r.user_id, type: "lead_followup_reminder", title: titulo, body: r.note ?? "Escríbele o llámale y marca el resultado.", link });
        if (u.email && !u.notifications_opt_out) {
          const m = emailHtml(titulo, [r.note ? `Tu nota: ${r.note}` : "Escríbele o llámale.", "Al terminar, marca el resultado en la plataforma."], `${PLATFORM_URL}${link}`);
          await sendRaw(u.email, `📞 ${titulo}`, m.html, m.text).catch(e => console.error("[seguimientos] email failed:", e));
        }
        stats.pre++;
      }
    }

    // 2) Sigue pendiente 20 h después → un solo aviso en la campana.
    if (!r.overdue_notified_at && nowMs - t >= 20 * 3_600_000) {
      const { data: claimed } = await sb.from("lead_seguimientos")
        .update({ overdue_notified_at: now.toISOString() }).eq("id", r.id).is("overdue_notified_at", null).select("id");
      if ((claimed ?? []).length > 0) {
        await createNotification({ user_id: r.user_id, type: "lead_followup_overdue", title: `Seguimiento pendiente con ${leadName}`, body: "Márcalo como hecho, cámbiale la fecha o cancélalo.", link });
        stats.vencidos++;
      }
    }
  }

  // 3) Resumen de las 8:00 de Berlín: seguimientos de hoy + vencidos.
  if (berlinHour(now) === 8) {
    const hoy = berlinYmd(now);
    const porUsuario = new Map<string, Row[]>();
    for (const r of vivos) {
      const esHoy = berlinYmd(new Date(r.scheduled_at)) === hoy;
      const vencido = new Date(r.scheduled_at).getTime() < nowMs;
      if (!esHoy && !vencido) continue;
      porUsuario.set(r.user_id, [...(porUsuario.get(r.user_id) ?? []), r]);
    }
    // Inicio del día de Berlín en UTC (aprox. con margen: 26 h atrás basta
    // para no repetir el resumen el mismo día).
    const desde = new Date(nowMs - 20 * 3_600_000).toISOString();
    for (const [userId, list] of porUsuario) {
      const { data: ya } = await sb.from("notifications").select("id")
        .eq("user_id", userId).eq("type", "lead_followup_morning").gte("created_at", desde).limit(1);
      if ((ya ?? []).length > 0) continue;
      const u = one(list[0].users); if (!u) continue;
      const link = linkOf(u.role);
      list.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
      const titulo = list.length === 1 ? "Hoy tienes 1 seguimiento" : `Hoy tienes ${list.length} seguimientos`;
      const lineas = list.map(r => {
        const venc = berlinYmd(new Date(r.scheduled_at)) !== hoy;
        return `• ${venc ? "Pendiente" : berlinHm(r.scheduled_at)} — ${(one(r.leads)?.name ?? "Lead").trim()}${r.note ? ` (${r.note})` : ""}`;
      });
      const id = await createNotification({ user_id: userId, type: "lead_followup_morning", title: titulo, body: lineas.slice(0, 3).join("  "), link });
      // Si el usuario silenció los avisos, createNotification devuelve null y no hay correo.
      if (id && u.email) {
        const m = emailHtml(titulo, lineas, `${PLATFORM_URL}${link}`);
        await sendRaw(u.email, `📞 ${titulo}`, m.html, m.text).catch(e => console.error("[seguimientos] email failed:", e));
      }
      stats.manana++;
    }
  }
  return stats;
}
