import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { sendRaw } from "@/lib/email/send";
import { buildEmailActionUrl } from "@/lib/email-action-token";
import { renderTrialReconfirmAsk, renderTrialReconfirmReleased } from "@/lib/email/templates/trial-reconfirm";
import { notifyTeacherClassChanged } from "@/lib/assignee-notifications";
import { removeTeacherCalendarEvents } from "@/lib/teacher-calendar-sync";
import { sendWhatsappText } from "@/lib/whatsapp";

/**
 * GET/POST /api/cron/trial-reconfirm — cada hora.
 *
 * Reconfirmación de clases de prueba reservadas con mucha antelación
 * (Gelfis 2026-11-24, "opción A"). Datos jul–nov 2026: quien reserva
 * con ≥8 días de antelación convierte al 2 % (vs 7–10 % con 1–7 días).
 *
 * Aplica a trials `scheduled` cuya antelación de reserva
 * (scheduled_at − created_at) supera LONG_LEAD_DAYS y que el lead NO ha
 * confirmado (classes.student_confirmed_at o leads.trial_confirmed_at
 * posterior a la reserva):
 *
 *   1. ASK  — ~48 h antes: email "¿sigues contando con tu clase?" con
 *             botón de confirmar. Marca ASK_TAG en notes_admin.
 *   2. FREE — a RELEASE_HOURS_BEFORE de la clase, si sigue sin confirmar:
 *             cancela la clase (libera el hueco para el embudo), borra
 *             los eventos de calendario, avisa al profe (helper estándar)
 *             y manda al lead el email "hemos liberado tu plaza" con
 *             enlace para reservar otra. Sin WhatsApp (email-first).
 *
 * Solo libera clases a las que se les pidió reconfirmación (ASK_TAG):
 * nunca cancela una clase sin aviso previo.
 *
 * Gelfis 2027-01-02:
 *   - Umbral de antelación 7 → 3 días.
 *   - El ASK se envía a TODOS los que reservaron con >3 días. A quien ya
 *     confirmó (al reservar o con la setter) le llega la versión suave,
 *     sin plazo, y NUNCA se libera: solo se busca una confirmación
 *     reciente (quien confirma en las últimas 48 h asiste el 71 %).
 *   - No se libera si el lead escribió por WhatsApp/email después del
 *     ASK (las respuestas "sí" las marca la setter a mano): se deja una
 *     nota y un aviso al equipo para que la confirme.
 *   - WhatsApp (ASK a no confirmados + aviso de plaza liberada con
 *     motivo y enlace): solo si system_config.trial_reconfirm_wa = "on".
 *
 * Auth: Bearer CRON_SECRET o X-Cron-Secret.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LONG_LEAD_DAYS       = 3;
const ASK_FROM_HOURS       = 42;   // se pide entre 42 y 50 h antes
const ASK_TO_HOURS         = 50;
const RELEASE_HOURS_BEFORE = 18;   // plazo para confirmar
const ASK_TAG     = "[trial_reconfirm_asked]";
const RELEASE_TAG = "[trial_reconfirm_released]";
const HOLD_TAG    = "[trial_reconfirm_hold]";
const PLATFORM_URL = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");

function authorised(req: Request): boolean {
  const e = process.env.CRON_SECRET;
  if (!e) return false;
  const b = req.headers.get("authorization");
  if (b && b.toLowerCase().startsWith("bearer ") && b.slice(7).trim() === e) return true;
  return req.headers.get("x-cron-secret") === e;
}

export async function GET(req: Request)  { return run(req); }
export async function POST(req: Request) { return run(req); }

type LeadRow = {
  id: string; name: string | null; email: string | null; status: string | null;
  whatsapp_normalized: string | null;
  trial_confirmed_at: string | null; ai_paused_until: string | null;
  reschedule_state: { phase?: string } | null;
};
type ClassRow = {
  id: string; scheduled_at: string; created_at: string; notes_admin: string | null;
  short_code: string | null;
  student_confirmed_at: string | null; lead_id: string | null;
  lead: LeadRow | LeadRow[] | null;
};
const flat = <T,>(x: T | T[] | null | undefined): T | null => !x ? null : Array.isArray(x) ? x[0] ?? null : x;

function berlin(iso: string | number): string {
  return new Date(iso).toLocaleString("es-ES", {
    timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long",
    hour: "2-digit", minute: "2-digit",
  }) + " (Berlín)";
}

/** WhatsApp del ASK — solo a quien NO ha confirmado. Copy de Gelfis (2027-01-02). */
function buildAskWa(a: { first: string; startDate: string; deadline: string; confirmUrl: string | null }): string {
  return [
    `Hola ${a.first} 👋 Soy Stiv, de la academia Aprender-Aleman.de.`,
    ``,
    `Tu clase de prueba de alemán es el ${a.startDate}.`,
    ``,
    a.confirmUrl
      ? `¿Me confirmas por favor que vas a poder conectarte? Hazlo aquí con un toque:\n👉 ${a.confirmUrl}`
      : `¿Me confirmas por favor por aquí que vas a poder conectarte?`,
    ``,
    `Si no recibimos tu confirmación antes del ${a.deadline}, tendremos que darle tu lugar a otra persona. Avísame si no podrás asistir y reagendamos para otro momento sin problema 😊.`,
  ].join("\n");
}

/** WhatsApp al liberar la plaza: motivo + enlace. Copy de Gelfis (2027-01-02). */
function buildReleasedWa(a: { first: string; startDate: string; bookUrl: string }): string {
  return [
    `Hola ${a.first} 👋`,
    ``,
    `Como no recibimos tu confirmación, liberamos tu clase de prueba del ${a.startDate} para otra persona.`,
    ``,
    `Si mantienes el interés en aprender alemán, puedes reservar otra clase de prueba gratis aquí:`,
    `👉 ${a.bookUrl}`,
  ].join("\n");
}

function isLongLead(c: ClassRow): boolean {
  return Date.parse(c.scheduled_at) - Date.parse(c.created_at) > LONG_LEAD_DAYS * 86_400_000;
}

function isConfirmed(c: ClassRow, lead: LeadRow): boolean {
  if (c.student_confirmed_at) return true;
  // trial_confirmed_at vive en el lead: solo cuenta si es posterior a
  // esta reserva (un lead con trials previos puede arrastrar uno viejo).
  return !!lead.trial_confirmed_at && Date.parse(lead.trial_confirmed_at) >= Date.parse(c.created_at);
}

async function run(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const dryRun = new URL(req.url).searchParams.get("dry") === "1";

  const sb = supabaseAdmin();
  const now = Date.now();
  const select = `
    id, scheduled_at, created_at, notes_admin, short_code, student_confirmed_at, lead_id,
    lead:leads!inner(id, name, email, whatsapp_normalized, status, trial_confirmed_at, ai_paused_until, reschedule_state)
  `;

  const result = { asked: [] as string[], released: [] as string[], held: [] as string[], skipped: 0, dryRun, wa: false, copy: "2027-01-02b" };

  // WhatsApp apagado por defecto: se enciende con system_config.trial_reconfirm_wa = "on".
  const { data: waCfg } = await sb.from("system_config").select("value").eq("key", "trial_reconfirm_wa").maybeSingle();
  const waOn = String((waCfg as { value?: unknown } | null)?.value ?? "").replace(/"/g, "").trim().toLowerCase() === "on";
  result.wa = waOn;

  // ── 1. ASK ─────────────────────────────────────────────────────────
  const { data: toAsk } = await sb.from("classes").select(select)
    .eq("is_trial", true).eq("status", "scheduled")
    .gte("scheduled_at", new Date(now + ASK_FROM_HOURS * 3600_000).toISOString())
    .lte("scheduled_at", new Date(now + ASK_TO_HOURS * 3600_000).toISOString());

  for (const c of (toAsk ?? []) as ClassRow[]) {
    const lead = flat(c.lead);
    if (!lead) { result.skipped++; continue; }
    if ((c.notes_admin ?? "").includes(ASK_TAG)) continue;
    if (!isLongLead(c)) continue;
    const confirmed = isConfirmed(c, lead);
    // Ya confirmado → solo email suave. Sin confirmar → email y/o WhatsApp.
    const canWa = waOn && !confirmed && !!lead.whatsapp_normalized;
    if (!lead.email && !canWa) { result.skipped++; continue; }
    if (lead.status === "converted") { result.skipped++; continue; }
    if (lead.reschedule_state?.phase?.startsWith("AWAITING_")) { result.skipped++; continue; }
    if (lead.ai_paused_until && Date.parse(lead.ai_paused_until) > now) { result.skipped++; continue; }

    const first = (lead.name ?? "").trim().split(/\s+/)[0] || "hola";
    if (dryRun) { result.asked.push(`${first} · ${berlin(c.scheduled_at)} · ${confirmed ? "ya confirmado (suave)" : "sin confirmar"}${canWa ? " · +WA" : ""}`); continue; }

    // Lock idempotente: marcamos antes de enviar.
    const { data: locked } = await sb.from("classes")
      .update({ notes_admin: `${c.notes_admin ?? ""}\n${ASK_TAG} ${new Date().toISOString()}`.trim() })
      .eq("id", c.id).eq("status", "scheduled")
      .not("notes_admin", "ilike", `%${ASK_TAG}%`)
      .select("id").maybeSingle();
    // notes_admin NULL no pasa el filtro "not ilike" → reintento sin él.
    let ok = !!locked;
    if (!ok && c.notes_admin == null) {
      const { data: l2 } = await sb.from("classes")
        .update({ notes_admin: `${ASK_TAG} ${new Date().toISOString()}` })
        .eq("id", c.id).is("notes_admin", null).select("id").maybeSingle();
      ok = !!l2;
    }
    if (!ok) continue;

    const deadlineLabel = berlin(Date.parse(c.scheduled_at) - RELEASE_HOURS_BEFORE * 3600_000);
    let anyOk = false;
    if (lead.email) {
      const { subject, html, text } = renderTrialReconfirmAsk({
        leadName:      first,
        startDate:     berlin(c.scheduled_at),
        deadline:      deadlineLabel,
        confirmUrl:    buildEmailActionUrl({ leadId: lead.id, classId: c.id, action: "confirm" }),
        rescheduleUrl: buildEmailActionUrl({ leadId: lead.id, classId: c.id, action: "reschedule" }),
        soft:          confirmed,
      });
      const r = await sendRaw(lead.email, subject, html, text);
      anyOk = anyOk || r.ok;
      await sb.from("lead_timeline").insert({
        lead_id: lead.id,
        type:    r.ok ? "system_message_sent" : "send_failed",
        author:  "system",
        content: r.ok
          ? (confirmed
              ? `📧 Reconfirmación pedida (reservó con >${LONG_LEAD_DAYS} días; ya había confirmado: versión suave, no se libera).`
              : `📧 Reconfirmación pedida (reservó con >${LONG_LEAD_DAYS} días de antelación). Si no confirma antes de ${RELEASE_HOURS_BEFORE} h de la clase, se libera la plaza.`)
          : `📧 Falló el email de reconfirmación: ${r.error}`,
        metadata: { channel: "email", kind: "trial_reconfirm_ask", class_id: c.id, sent_to: lead.email, soft: confirmed },
      });
    }
    if (canWa && lead.whatsapp_normalized) {
      const waText = buildAskWa({
        first, startDate: berlin(c.scheduled_at), deadline: deadlineLabel,
        confirmUrl: c.short_code ? `${PLATFORM_URL}/c/${c.short_code}/confirmar` : null,
      });
      const w = await sendWhatsappText(lead.whatsapp_normalized, waText, {
        kind: "trial_reconfirm_ask", channel: "setter", leadId: lead.id,
        dedupKey: `trial_reconfirm_ask:${c.id}`,
      });
      anyOk = anyOk || w.ok;
      await sb.from("lead_timeline").insert({
        lead_id: lead.id,
        type:    w.ok ? "system_message_sent" : "send_failed",
        author:  "system",
        content: w.ok
          ? `💬 WA de reconfirmación enviado a ${lead.whatsapp_normalized}`
          : `💬 Falló el WA de reconfirmación: ${w.reason ?? "unknown"}`,
        metadata: { channel: "whatsapp", kind: "trial_reconfirm_ask", class_id: c.id, reason: w.ok ? undefined : w.reason },
      });
    }
    if (anyOk) result.asked.push(c.id);
  }

  // ── 2. FREE ────────────────────────────────────────────────────────
  const { data: toFree } = await sb.from("classes").select(select)
    .eq("is_trial", true).eq("status", "scheduled")
    .ilike("notes_admin", `%${ASK_TAG}%`)
    .gt("scheduled_at", new Date(now).toISOString())
    .lte("scheduled_at", new Date(now + RELEASE_HOURS_BEFORE * 3600_000).toISOString());

  for (const c of (toFree ?? []) as ClassRow[]) {
    const lead = flat(c.lead);
    if (!lead) continue;
    if ((c.notes_admin ?? "").includes(RELEASE_TAG)) continue;
    if (isConfirmed(c, lead) || lead.status === "converted") continue;
    if (lead.ai_paused_until && Date.parse(lead.ai_paused_until) > now) { result.skipped++; continue; }

    const first = (lead.name ?? "").trim().split(/\s+/)[0] || "hola";

    // ¿Escribió después del ASK? Las respuestas por WhatsApp ("sí") las
    // marca la setter a mano, así que no liberamos: avisamos al equipo.
    const askedAt = /\[trial_reconfirm_asked\]\s+(\S+)/.exec(c.notes_admin ?? "")?.[1];
    const sinceIso = askedAt && !Number.isNaN(Date.parse(askedAt))
      ? new Date(Date.parse(askedAt)).toISOString()
      : new Date(Date.parse(c.scheduled_at) - ASK_TO_HOURS * 3600_000).toISOString();
    const { data: replies } = await sb.from("lead_timeline").select("id")
      .eq("lead_id", lead.id).eq("type", "lead_message_received")
      .gte("timestamp", sinceIso).limit(1);
    if ((replies ?? []).length > 0) {
      if ((c.notes_admin ?? "").includes(HOLD_TAG)) continue;
      if (dryRun) { result.held.push(`${first} · ${berlin(c.scheduled_at)}`); continue; }
      await sb.from("classes")
        .update({ notes_admin: `${c.notes_admin ?? ""}\n${HOLD_TAG} ${new Date().toISOString()}`.trim() })
        .eq("id", c.id);
      await sb.from("lead_timeline").insert({
        lead_id: lead.id, type: "agent_note", author: "system",
        content: `⏸️ No se liberó la clase del ${berlin(c.scheduled_at)}: el lead escribió después de la reconfirmación. Falta revisar su mensaje y marcar la confirmación.`,
        metadata: { class_id: c.id, kind: "trial_reconfirm_hold" },
      });
      const { data: team } = await sb.from("users").select("id").in("role", ["setter", "admin", "superadmin"]).eq("active", true);
      const rows = ((team ?? []) as Array<{ id: string }>).map(u => ({
        user_id: u.id, type: "class_updated",
        title: `💬 ${lead.name ?? "Un lead"} escribió y su clase sigue sin confirmar`,
        body:  `Clase de prueba del ${berlin(c.scheduled_at)}. Revisa su mensaje y márcala como confirmada; si no, queda en pie sin confirmar.`,
        link:  `/admin/leads/${lead.id}`, class_id: c.id,
      }));
      if (rows.length) await sb.from("notifications").insert(rows).then(() => {}, () => {});
      result.held.push(c.id);
      continue;
    }

    if (dryRun) { result.released.push(`${first} · ${berlin(c.scheduled_at)}`); continue; }

    const { data: cancelled } = await sb.from("classes")
      .update({
        status: "cancelled",
        updated_at: new Date().toISOString(),
        notes_admin: `${c.notes_admin ?? ""}\n${RELEASE_TAG} ${new Date().toISOString()}`.trim(),
      })
      .eq("id", c.id).eq("status", "scheduled")
      .select("id").maybeSingle();
    if (!cancelled) continue;

    await removeTeacherCalendarEvents([c.id]).catch(e => console.error("[trial-reconfirm] gcal cleanup failed:", e));
    await notifyTeacherClassChanged({
      classId: c.id, kind: "cancelled", previousDate: c.scheduled_at,
      actorUserId: null, actorLabel: "sistema (el alumno no confirmó)",
    });

    await sb.from("lead_timeline").insert({
      lead_id: lead.id,
      type:    "status_change",
      author:  "system",
      content: `🚫 Clase de prueba liberada (${berlin(c.scheduled_at)}): no confirmó la reconfirmación.`,
      metadata: { class_id: c.id, kind: "trial_reconfirm_released" },
    });

    if (lead.email) {
      const { subject, html, text } = renderTrialReconfirmReleased({
        leadName:  first,
        startDate: berlin(c.scheduled_at),
        bookUrl:   `${PLATFORM_URL}/agendar/cuando?lead=${lead.id}&from=trial_released`,
      });
      const r = await sendRaw(lead.email, subject, html, text);
      await sb.from("lead_timeline").insert({
        lead_id: lead.id,
        type:    r.ok ? "system_message_sent" : "send_failed",
        author:  "system",
        content: r.ok ? `📧 Aviso de plaza liberada enviado a ${lead.email}` : `📧 Falló el aviso de plaza liberada: ${r.error}`,
        metadata: { channel: "email", kind: "trial_reconfirm_released", class_id: c.id },
      });
    }

    if (waOn && lead.whatsapp_normalized) {
      const waText = buildReleasedWa({
        first, startDate: berlin(c.scheduled_at),
        bookUrl: `${PLATFORM_URL}/agendar/cuando?lead=${lead.id}&from=trial_released`,
      });
      const w = await sendWhatsappText(lead.whatsapp_normalized, waText, {
        kind: "trial_reconfirm_released", channel: "setter", leadId: lead.id,
        dedupKey: `trial_reconfirm_released:${c.id}`,
      });
      await sb.from("lead_timeline").insert({
        lead_id: lead.id,
        type:    w.ok ? "system_message_sent" : "send_failed",
        author:  "system",
        content: w.ok
          ? `💬 WA de plaza liberada enviado a ${lead.whatsapp_normalized}`
          : `💬 Falló el WA de plaza liberada: ${w.reason ?? "unknown"}`,
        metadata: { channel: "whatsapp", kind: "trial_reconfirm_released", class_id: c.id, reason: w.ok ? undefined : w.reason },
      });
    }

    // Sin otra trial futura → el lead vuelve a "en conversación".
    const { data: remaining } = await sb.from("classes").select("id")
      .eq("lead_id", lead.id).eq("is_trial", true).eq("status", "scheduled")
      .gte("scheduled_at", new Date().toISOString()).limit(1);
    if (!remaining || remaining.length === 0) {
      const update: Record<string, unknown> = { trial_scheduled_at: null };
      if (lead.status === "trial_scheduled" || lead.status === "trial_reminded") update.status = "in_conversation";
      await sb.from("leads").update(update).eq("id", lead.id);
    }
    result.released.push(c.id);
  }

  return NextResponse.json({ ok: true, ...result });
}
