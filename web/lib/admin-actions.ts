// Server-side helpers shared by the /api/admin/* routes.
// Every mutation also writes to lead_timeline so the dashboard has an audit trail.

import { PLAN_CLUB, buildPlanClubWaText } from "./plan-club";
import { supabaseAdmin } from "./supabase";
import { sendWhatsappText } from "./whatsapp";
import { sendPostTrialFollowupEmail, sendPostTrialFollowupGenericEmail, sendTrialAttendedFollowupEmail, sendTrialAbsentFollowupEmail } from "./email/send";
import { getPack, getPackUrlWithOverride, type PackId, type PaymentType } from "./trial-packs";
import { getLeadTrialTeacher } from "./trial-compensation";
import { assignCloserPostTrial } from "./closer-actions";
import { startChain, cancelActiveChain } from "./chain-engine";
import { schedulePostTrialFollowup, bonoAccionRapida, buildFollowupText, cancelPendingFollowups } from "./post-trial-followups";
import { OBJECTION_CHIP_TO_CHAIN, type ObjectionChip } from "./chain-definitions";
import { buildTeacherRescheduleLeadMessage, teacherRescheduleReasonLabel, type TeacherRescheduleReason } from "./trial-reschedule-reason";
import { formatBerlinFull } from "./time";

/**
 * Tag interno: cuando se setea, Stiv debe escalar a `needs_human` la
 * próxima vez que el lead responda algo (porque le acabamos de mandar
 * el link de pago y cualquier respuesta — "sí", "ya pagué", "tuve un
 * problema" — requiere acción humana). El valor es el timestamp en
 * que se armó el envío.
 */
const AWAITING_PAYMENT_KEY = "awaiting_payment_confirmation_since";

/**
 * Cuando el envío WA del sistema falla por motivos "recuperables"
 * (cap diario del setter V6 agotado, night gate, hourly cap), guardamos
 * el texto exacto + waLink listo en un agent_note tipo "wa_manual_pending".
 * Gelfis puede ver la cola en /api/admin/wa/pending-manual y enviarlos
 * desde su WhatsApp Business sin tener que reconstruir nada.
 *
 * Gelfis 2026-11-17.
 */
function isCapFailure(reason: string | undefined): boolean {
  if (!reason) return false;
  return /^(setter_daily_cap|night_gate|hourly_cap_reached|daily_cap_reached)/.test(reason);
}

export async function stashPendingManualWa(args: {
  sb: ReturnType<typeof supabaseAdmin>;
  leadId: string;
  phone: string;
  text: string;
  kind: string;
  reason: string;
}): Promise<void> {
  // Dedupe: si ya hay un wa_manual_pending no enviado para este lead +
  // original_kind en las últimas 24h, no crear otro (evita que el cron
  // genere 5 duplicados por lead al reintentar).
  const existing = await args.sb
    .from("lead_timeline")
    .select("id")
    .eq("lead_id", args.leadId)
    .eq("metadata->>kind", "wa_manual_pending")
    .eq("metadata->>original_kind", args.kind)
    .is("metadata->sent_manual_at", null)
    .gte("timestamp", new Date(Date.now() - 24 * 3600_000).toISOString())
    .limit(1);
  if ((existing.data?.length ?? 0) > 0) return;
  const phoneNoPlus = args.phone.replace(/^\+/, "");
  const waLink = `https://api.whatsapp.com/send?phone=${phoneNoPlus}&text=${encodeURIComponent(args.text)}`;
  await args.sb.from("lead_timeline").insert({
    lead_id: args.leadId,
    type:    "agent_note",
    author:  "gelfis",
    content: `📋 WA auto bloqueado (${args.reason}) — preparado para envío manual desde WhatsApp Business`,
    metadata: {
      kind: "wa_manual_pending",
      channel: "whatsapp",
      original_kind: args.kind,
      phone: args.phone,
      text: args.text,
      wa_link: waLink,
      reason: args.reason,
    },
  });
}

export async function addGelfisNote(leadId: string, note: string): Promise<void> {
  const sb = supabaseAdmin();
  const clean = note.trim();
  if (!clean) return;
  await sb.from("gelfis_notes").insert({ lead_id: leadId, note: clean });
  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "gelfis_note",
    author: "gelfis",
    content: clean,
  });
}

export async function markConverted(leadId: string): Promise<void> {
  const sb = supabaseAdmin();
  await sb.from("leads").update({ status: "converted", converted_at: new Date().toISOString(), next_contact_date: null }).eq("id", leadId);
  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "conversion",
    author: "gelfis",
    content: "Payment confirmed — lead converted.",
    metadata: { trigger_welcome: true },
  });
}

export async function markLost(leadId: string, reason = "Marked lost by admin"): Promise<void> {
  const sb = supabaseAdmin();
  await sb.from("leads").update({ status: "lost", next_contact_date: null }).eq("id", leadId);
  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "gelfis",
    content: reason,
  });
}

export async function reactivate(leadId: string): Promise<void> {
  const sb = supabaseAdmin();
  // Moves the lead back into the pipeline — Agent 0 will pick it up on next tick.
  await sb
    .from("leads")
    .update({ status: "in_conversation", next_contact_date: new Date().toISOString() })
    .eq("id", leadId);
  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "gelfis",
    content: "Reactivated — auto follow-up resumed.",
  });
}

/**
 * The lead attended their trial class. Move them back into the normal
 * conversation pipeline (Stiv can answer, agent_0 stays paused while
 * we figure out conversion) and ship a quick WhatsApp follow-up so
 * the lead has a clear next step. If they reply "sí, me interesa",
 * Gelfis takes over from /admin/leads/{id} → "Convertir en estudiante".
 */
export type AttendedOptions = {
  objective:   string;
  packId:      PackId;
  paymentType: PaymentType;
  nivel?:      string;
  fullUrl?:    string;
  packLabel?:  string;
  metaLabel?:  string;
  ritmoLabel?: string;
  fechaLlegada?: string;
  isOneTime?:  boolean;
};

export async function markTrialAttendedAwaitingConversion(
  leadId: string,
  opts?: AttendedOptions,
  /** Closer (Gelfis 2026-12-08): el WhatsApp + email salen automáticos
   *  desde el número de la academia (los leads desconfiaban de un enlace
   *  llegado desde el móvil del closer), con copy propio y sin +24 h. */
  mode?: { closerName?: string; planLines?: string[] },
): Promise<void> {
  const sb = supabaseAdmin();
  const { data: leadRow } = await sb
    .from("leads")
    .select("name, language, whatsapp_normalized, email, trial_attended_at")
    .eq("id", leadId)
    .maybeSingle();
  const lead = (leadRow ?? null) as {
    name: string | null; language: "es" | "de" | null;
    whatsapp_normalized: string | null; email: string | null;
    trial_attended_at: string | null;
  } | null;

  // Seguimiento coherente:
  //   - Si el lead NO responde en 24 h tras recibir el link → el cron
  //     `tick_due_followups` lo re-toca y Stiv le manda un nudge según
  //     el contexto de la conversación.
  //   - Si el lead RESPONDE algo ("sí", "ya pagué", "tuve un problema")
  //     → el sistema lo marca como `needs_human` para que Gelfis cierre
  //     la venta a mano (es escalado, no auto-respuesta de Stiv). Esto
  //     se hace en el handler de mensajes entrantes leyendo el flag
  //     `awaiting_payment_confirmation_since` en lead_meta.
  // Gelfis 2026-08-01: chain2_link_sent (motor lead_chains) cubre los
  // follow-ups post-clase con enlace de pago. El cron legacy
  // post-trial-followups fue eliminado. next_contact_date se deja
  // seteado como sombrero para dashboards internos, pero no dispara
  // envío por sí solo (el chain-processor lo hace via lead_chains).
  const followupAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

  // Cargamos la metadata existente para no pisarla.
  const { data: metaRow } = await sb
    .from("leads")
    .select("meta")
    .eq("id", leadId)
    .maybeSingle();
  const existingMeta = (metaRow?.meta && typeof metaRow.meta === "object") ? metaRow.meta as Record<string, unknown> : {};

  await sb
    .from("leads")
    .update({
      status: "trial_attended",
      // Timestamp explícito — fuente de verdad para la métrica de
      // asistencia en /admin/ads (migration 063). Antes el dashboard
      // contaba con substring match en lead_timeline; ahora lee este
      // campo directamente, sin riesgo de romperse por cambios de copy.
      // NO se pisa si ya existe: el bono de 48h y la rotación del closer
      // cuelgan de la hora original (un re-envío de oferta la reseteaba).
      trial_attended_at: lead?.trial_attended_at ?? new Date().toISOString(),
      next_contact_date: followupAt,
      meta: opts ? {
        ...existingMeta,
        [AWAITING_PAYMENT_KEY]: new Date().toISOString(),
        last_offered_pack:    opts.packId,
        last_offered_payment: opts.paymentType,
        last_offered_objective: opts.objective,
      } : existingMeta,
    })
    .eq("id", leadId);

  // CRM Closer F2 (Gelfis 2026-11-25, revierte la regla 2026-08-13):
  // rotación automática SIN cadencia; el closer espera a la tarea de 24h.
  await assignCloserPostTrial(leadId, "trial_attended").catch((e) =>
    console.warn("[markTrialAttended] assignCloserPostTrial:", e instanceof Error ? e.message : e));

  // FIX bug Saul 2026-06-13: si entre la "no asistencia" + reactivacion
  // y el "asistio" final se encolaron mensajes auto-generados (revival,
  // follow-ups Stiv pendientes, recordatorios atrasados), cancelarlos
  // todos AHORA. Asi solo sale el post_trial_followup con el link de
  // pago — no un "¿quedó alguna duda?" descontextualizado.
  try {
    const phone = lead?.whatsapp_normalized ?? null;
    if (phone) {
      const { error: cancelErr, count } = await sb
        .from("outbound_queue")
        .update({
          status: "failed_permanent",
          last_error: "Auto-cancelado: lead marcado attended posteriormente; el mensaje queda obsoleto",
          updated_at: new Date().toISOString(),
        }, { count: "exact" })
        .eq("phone_e164", phone)
        .eq("status", "queued")
        .neq("kind", "post_trial_followup");
      if (cancelErr) {
        console.warn(`[markTrialAttended] no pude cancelar queued de ${phone}: ${cancelErr.message}`);
      } else if ((count ?? 0) > 0) {
        console.log(`[markTrialAttended] cancelados ${count} mensajes obsoletos en cola para ${phone}`);
      }
    }
  } catch (e) {
    console.warn("[markTrialAttended] cleanup queue exception:", e instanceof Error ? e.message : e);
  }

  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "gelfis",
    content: opts
      ? `Lead attended trial — pack: ${opts.packId}, payment: ${opts.paymentType}, objective: "${opts.objective}". Awaiting payment confirmation. Soft follow-up +24h. Escalate to needs_human on any reply.`
      : "Lead attended trial — awaiting conversion decision. Soft follow-up scheduled +24h.",
    metadata: opts ? { pack_id: opts.packId, payment_type: opts.paymentType, objective: opts.objective, awaiting_payment: true } : null,
  });

  // Gelfis 2026-12-03: si había un "Asistió" pendiente (sale a los 15 min),
  // se cancela: el lead recibe solo el mensaje con el enlace de inscripción.
  await cancelPendingFollowups(leadId, "offer_sent").catch(() => 0);

  // Gelfis 2026-12-03 (caso Mar): el WhatsApp + email con el enlace sale
  // 3 min después (cron post-trial-followups-24h → sendOfferInitialMessages).
  // Si el profe corrige la oferta en ese tiempo, schedulePostTrialFollowup
  // reemplaza la pendiente y el lead recibe SOLO la última.
  const packLinkQ = opts
    ? (opts.fullUrl || getPackUrlWithOverride(opts.packId, opts.paymentType) || `https://aprender-aleman.de/inscripciones?ref=${leadId}`)
    : `https://aprender-aleman.de/inscripciones?ref=${leadId}`;
  await schedulePostTrialFollowup({
    leadId,
    // Misma fila "enviar_enlace" con inicial=true (sin migración): el cron
    // envía el Msg 1 y luego programa el +24 h normal.
    kind: "enviar_enlace",
    delayMs: OFFER_DEBOUNCE_MS,
    context: {
      inicial: true,
      packLink: packLinkQ,
      ...(mode?.closerName !== undefined ? { closerName: mode.closerName, planLines: mode.planLines ?? [] } : {}),
      ...(opts ? {
        packId: opts.packId,
        paymentType: opts.paymentType,
        objective: opts.objective,
        packLabel: opts.packLabel || getPack(opts.packId)?.name || opts.packId,
      } : {}),
    },
  }).catch(err => console.warn("[markTrialAttended] schedule enlace inicial error:", err));
}

/** Espera antes de enviar la oferta: absorbe correcciones rápidas del profe. */
export const OFFER_DEBOUNCE_MS = 3 * 60 * 1000;

/**
 * Msg 1 de "Enviar enlace de inscripción" (WhatsApp + email), enviado por
 * el cron 3 min después de que el profe envía la oferta. Si ese mismo
 * enlace ya le llegó al lead por WhatsApp en las últimas 24 h, no se
 * repite nada. Al terminar programa el recordatorio +24 h.
 */
export async function sendOfferInitialMessages(leadId: string, ctx: {
  packLink: string; packId?: string; paymentType?: string; objective?: string; packLabel?: string;
  /** Dúo/Trío: texto editado por el profe; solo WhatsApp, sin email ni +24 h. */
  grupoMessage?: string;
  /** Presente → lo pidió un closer: copy propio, kind propio y sin +24 h. */
  closerName?: string;
  /** Detalle del plan (closer): una línea por dato. */
  planLines?: string[];
  /** Plan Club (145 €/mes): copy propio, WhatsApp + email, sin bono ni +24 h. */
  planClub?: boolean;
}): Promise<{ waOk: boolean; emailOk: boolean; reason?: string }> {
  const sb = supabaseAdmin();
  const { data: leadRow } = await sb
    .from("leads")
    .select("name, language, whatsapp_normalized, email, trial_attended_at")
    .eq("id", leadId)
    .maybeSingle();
  const lead = (leadRow ?? null) as {
    name: string | null; language: "es" | "de" | null;
    whatsapp_normalized: string | null; email: string | null;
    trial_attended_at: string | null;
  } | null;
  if (!lead) return { waOk: false, emailOk: false, reason: "lead_not_found" };

  const packLink = ctx.packLink;
  const { data: prev } = await sb
    .from("wa_delivery_tracking")
    .select("id")
    .eq("lead_id", leadId)
    // El closer reenvía a propósito un enlace que el lead quizá ya recibió
    // del profe: solo se bloquea si ESTE mismo envío de closer ya salió.
    .eq("kind", ctx.closerName !== undefined ? "trial_inscription_closer" : "trial_inscription_initial")
    .gte("sent_at", new Date(Date.now() - 24 * 3600_000).toISOString())
    .ilike("original_text", `%${packLink}%`)
    .limit(1);
  if ((prev?.length ?? 0) > 0) {
    await sb.from("lead_timeline").insert({
      lead_id: leadId, type: "agent_note", author: "system",
      content: "⏭️ Oferta no reenviada: el lead ya recibió este mismo enlace en las últimas 24 h",
      metadata: { kind: "offer_duplicate_skipped", pack_link: packLink },
    });
    return { waOk: false, emailOk: false, reason: "duplicate_offer_24h" };
  }

  if (ctx.grupoMessage) {
    if (!lead.whatsapp_normalized) return { waOk: false, emailOk: false, reason: "no_whatsapp_on_lead" };
    const res = await sendWhatsappText(lead.whatsapp_normalized, ctx.grupoMessage, {
      kind: "trial_inscription_initial", channel: "setter", leadId,
    });
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: res.ok ? "system_message_sent" : "send_failed",
      author: "gelfis",
      content: res.ok
        ? `💬 Oferta ${ctx.packLabel ?? "Dúo/Trío"} enviada por WhatsApp a ${lead.whatsapp_normalized}`
        : `💬 Falló el WhatsApp de la oferta ${ctx.packLabel ?? "Dúo/Trío"}: ${res.reason}`,
      metadata: { kind: "post_trial_followup", channel: "whatsapp", category: "grupo", reason: res.ok ? undefined : res.reason },
    });
    if (!res.ok && isCapFailure(res.reason)) {
      await stashPendingManualWa({
        sb, leadId, phone: lead.whatsapp_normalized, text: ctx.grupoMessage,
        kind: "trial_inscription_initial", reason: res.reason ?? "unknown",
      }).catch(() => {});
    }
    return { waOk: res.ok, emailOk: false, reason: res.ok ? undefined : res.reason };
  }

  if (ctx.planClub) return sendPlanClubOfferMessages(sb, leadId, lead, ctx.closerName);

  if (ctx.closerName !== undefined) return sendCloserOfferMessages(sb, leadId, lead, ctx);

  const opts = ctx.packId ? {
    packId: ctx.packId, paymentType: ctx.paymentType ?? "", objective: ctx.objective ?? "", packLabel: ctx.packLabel,
  } : null;
  const firstName = (lead.name || "").split(/\s+/)[0] || "";
  let waOk = false;
  let emailOk = false;
  let waReason: string | undefined;
  if (lead.whatsapp_normalized) {

  // Copy Gelfis 2026-11-15 — Msg 1 "Enviar enlace de inscripción".
  // Tono directo (lead ya pidió el link) + bono 134€ como refuerzo.
  // Unificamos las 3 variantes: el enlace puede venir de opts (pack
  // específico del profe) o del fallback (/inscripciones?ref=leadId).
  // Copy aprobado por Gelfis 2026-12-03: bono real (sin valor en € ni
  // guía inexistente), fecha real de fin (asistencia + 48 h) y qué pasa
  // después del pago. Si el bono ya venció, el bloque desaparece.
  const planName = opts?.packLabel ?? "";
  const bono = bonoAccionRapida(lead.trial_attended_at);
  const text = [
    `Hola ${firstName} 🙌`,
    ``,
    planName
      ? `¡Gracias por tu clase de prueba! Aquí tienes el enlace para inscribirte en tu plan *${planName}*:`
      : `¡Gracias por tu clase de prueba! Aquí tienes el enlace para inscribirte en la academia:`,
    `👉 ${packLink}`,
    ...(bono.vivo ? [
      ``,
      `🎁 *Bono de Acción Rápida*`,
      `Si te inscribes antes del *${bono.texto}* (hora de Berlín), te llevas además:`,
      `✅ Una clase extra de conversación con tu profe, gratis`,
      `✅ Todas tus clases grabadas, para repasarlas cuando quieras`,
      `✅ La Serie de la academia: 10 capítulos para aprender con historias`,
    ] : []),
    ``,
    `*¿Qué pasa después del pago?*`,
    `1️⃣ Al momento recibes por correo tus accesos a la plataforma.`,
    `2️⃣ Tu profe te escribe por el chat para fijar tu primera clase.`,
    `3️⃣ Desde el primer día tienes SCHULE, con tus lecciones y ejercicios, y HANS, tu asistente de alemán 24/7.`,
    ...(ctx.packId === "kids" ? [] : [`4️⃣ Todos los sábados tienes el Club de conversación: una clase grupal incluida en tu plan.`]),
    ``,
    `¿Alguna duda con el plan o el pago? Escríbeme por aquí 😊`,
    `— Stiv, Aprender-Aleman.de`,
  ].join("\n");

  // Gelfis 2026-11-05 (Fase 1.5 migración v6): el follow-up post-clase
  // lleva el enlace de inscripción y es el disparador de chain2_link_sent.
  // Sale por el número setter calentado (v6) — bypassa el kill switch del
  // v5 castigado y mantiene la conversación en el mismo hilo en el que ya
  // le llegó la confirmación / recordatorios del trial.
  const res = await sendWhatsappText(lead.whatsapp_normalized, text, {
    kind: opts ? "trial_inscription_initial" : "trial_attended_initial",
    channel: "setter",
    leadId,
  });
  waOk = res.ok;
  waReason = res.ok ? undefined : res.reason;
  if (res.ok) {
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: "system_message_sent",
      author: "gelfis",
      content: `💬 Follow-up post-clase enviado a ${lead.whatsapp_normalized}${opts ? ` (pack ${opts.packId} / ${opts.paymentType})` : ""}`,
      metadata: {
        kind: "post_trial_followup",
        channel: "whatsapp",
        ...(opts ? { pack_id: opts.packId, payment_type: opts.paymentType, objective: opts.objective } : {}),
      },
    });
  } else {
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: "send_failed",
      author: "gelfis",
      content: `💬 Falló el follow-up post-clase: ${res.reason}`,
      metadata: { kind: "post_trial_followup", channel: "whatsapp", reason: res.reason },
    });
    if (isCapFailure(res.reason) && lead.whatsapp_normalized) {
      await stashPendingManualWa({
        sb, leadId, phone: lead.whatsapp_normalized, text,
        kind: opts ? "trial_inscription_initial" : "trial_attended_initial",
        reason: res.reason ?? "unknown",
      }).catch(() => {});
    }
  }

  }

  // ── Espejo por email ─────────────────────────────────────────────────
  // Mandamos el mismo follow-up por email cuando el lead nos dio email
  // en el funnel. Mismo wording que el WhatsApp (copy fijo de Gelfis),
  // con botón clickable al checkout del pack. Best-effort: si falla,
  // el WA ya fue suficiente — solo logueamos el fallo.
  if (lead?.email) {
    const langForEmail: "es" | "de" = "es";
    const ctaUrl = packLink;
    const packName = opts ? (opts.packLabel || opts.packId) : undefined;
    const emailRes = await sendTrialAttendedFollowupEmail(lead.email, {
      leadName: firstName || lead.name || "",
      language: langForEmail,
      ctaUrl,
      packName,
      bonoFin: (() => { const b = bonoAccionRapida(lead.trial_attended_at); return b.vivo ? b.texto : null; })(),
      sinClub: ctx.packId === "kids",
    });

    emailOk = emailRes.ok;
    if (emailRes.ok) {
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type:    "system_message_sent",
        author:  "gelfis",
        content: `📧 Follow-up post-clase enviado por email a ${lead.email}${opts ? ` (pack ${opts.packId} / ${opts.paymentType})` : ""}`,
        metadata: {
          kind:    "post_trial_followup",
          channel: "email",
          ...(opts ? { pack_id: opts.packId, payment_type: opts.paymentType, objective: opts.objective } : {}),
        },
      });
    } else {
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type:    "send_failed",
        author:  "gelfis",
        content: `📧 Falló el follow-up post-clase por email: ${emailRes.error ?? "unknown"}`,
        metadata: { kind: "post_trial_followup", channel: "email" },
      });
    }
  }

  // Gelfis 2026-11-15: chain2_link_sent desactivada. En su lugar,
  // agendamos UN ÚNICO follow-up +24h (post_trial_followups queue)
  // con dedup por respuesta del lead / conversión / nueva acción.
  await schedulePostTrialFollowup({
    leadId,
    kind: "enviar_enlace",
    context: opts ? {
      packId: opts.packId,
      paymentType: opts.paymentType,
      packLink,
      packLabel: opts.packLabel || undefined,
    } : { packLink },
  }).catch(err => console.warn("[sendOfferInitialMessages] schedule followup error:", err));

  return { waOk, emailOk, reason: waReason };
}

/** WhatsApp del enlace pedido por un closer — copy de Gelfis 2026-12-09. */
export function buildCloserOfferWaText(v: {
  firstName: string; closer: string; planName: string; planLines: string[]; link: string; bonoTexto: string | null;
}): string {
  const plan = v.planLines.length ? v.planLines : (v.planName ? [`📚 ${v.planName}`] : []);
  return [
    `Hola ${v.firstName} 👋`,
    `¡Nos alegra mucho acompañarte en tu proceso de aprender alemán!`,
    ``,
    `Aquí tienes tu enlace oficial de inscripción, con pago seguro a través de Stripe 🔒`,
    ...(plan.length ? [``, `*Tu plan*`, ...plan] : []),
    ``,
    `Inscríbete aquí:`,
    `👉 ${v.link}`,
    ...(v.bonoTexto ? [
      ``,
      `🎁 Si te inscribes antes del *${v.bonoTexto}* (hora de Berlín), activas tu *Bono de Acción Rápida*: una clase extra de conversación gratis, todas tus clases grabadas y la Serie de la academia.`,
    ] : []),
    ``,
    v.closer
      ? `¿Alguna duda? Responde aquí mismo y ${v.closer} te ayuda 😊`
      : `¿Alguna duda? Responde aquí mismo y te ayudamos 😊`,
    `— Stiv, Aprender-Aleman.de`,
  ].join("\n");
}

/**
 * Enlace del Plan Club (Gelfis 2026-12-12): WhatsApp + email desde la
 * academia, con copy propio. Sin bono (no hay profe ni clases que grabar)
 * y sin recordatorio +24 h.
 */
async function sendPlanClubOfferMessages(
  sb: ReturnType<typeof supabaseAdmin>,
  leadId: string,
  lead: { name: string | null; whatsapp_normalized: string | null; email: string | null },
  closerName?: string,
): Promise<{ waOk: boolean; emailOk: boolean; reason?: string }> {
  const firstName = (lead.name || "").split(/\s+/)[0] || "";
  const closer = (closerName ?? "").trim().split(/\s+/)[0] || "";
  let waOk = false, emailOk = false, waReason: string | undefined;

  if (lead.whatsapp_normalized) {
    const text = buildPlanClubWaText({ firstName, closer });
    const res = await sendWhatsappText(lead.whatsapp_normalized, text, {
      kind: "trial_inscription_initial", channel: "setter", leadId,
    });
    waOk = res.ok;
    waReason = res.ok ? undefined : res.reason;
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: res.ok ? "system_message_sent" : "send_failed",
      author: "gelfis",
      content: res.ok
        ? `💬 Enlace del Plan Club enviado por WhatsApp a ${lead.whatsapp_normalized}`
        : `💬 Falló el WhatsApp del enlace del Plan Club: ${res.reason}`,
      metadata: { kind: "post_trial_followup", channel: "whatsapp", category: "plan_club", reason: res.ok ? undefined : res.reason },
    });
    if (!res.ok && isCapFailure(res.reason)) {
      await stashPendingManualWa({
        sb, leadId, phone: lead.whatsapp_normalized, text,
        kind: "trial_inscription_initial", reason: res.reason ?? "unknown",
      }).catch(() => {});
    }
  }

  if (lead.email) {
    const emailRes = await sendTrialAttendedFollowupEmail(lead.email, {
      leadName: firstName || lead.name || "",
      language: "es",
      ctaUrl: PLAN_CLUB.url,
      planClub: true,
      ...(closerName !== undefined ? { closerName: closer } : {}),
    });
    emailOk = emailRes.ok;
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: emailRes.ok ? "system_message_sent" : "send_failed",
      author: "gelfis",
      content: emailRes.ok
        ? `📧 Enlace del Plan Club enviado por email a ${lead.email}`
        : `📧 Falló el email del enlace del Plan Club: ${emailRes.error ?? "unknown"}`,
      metadata: { kind: "post_trial_followup", channel: "email", category: "plan_club" },
    });
  }

  return { waOk, emailOk, reason: waReason ?? (lead.whatsapp_normalized ? undefined : "no_whatsapp_on_lead") };
}

/**
 * Enlace de inscripción pedido por un closer (Gelfis 2026-12-08). Sale
 * desde el número oficial de la academia, no desde el móvil del closer:
 * los leads desconfiaban de un enlace de pago llegado de un número
 * desconocido. Copy propio porque muchas veces el lead ya recibió el
 * enlace del profe. Sin +24 h: el seguimiento lo hace el closer.
 */
async function sendCloserOfferMessages(
  sb: ReturnType<typeof supabaseAdmin>,
  leadId: string,
  lead: { name: string | null; whatsapp_normalized: string | null; email: string | null; trial_attended_at: string | null },
  ctx: { packLink: string; packId?: string; paymentType?: string; packLabel?: string; closerName?: string; planLines?: string[] },
): Promise<{ waOk: boolean; emailOk: boolean; reason?: string }> {
  const firstName = (lead.name || "").split(/\s+/)[0] || "";
  const closer = (ctx.closerName ?? "").trim().split(/\s+/)[0] || "";
  const planName = ctx.packLabel ?? "";
  const bono = bonoAccionRapida(lead.trial_attended_at);
  let waOk = false, emailOk = false, waReason: string | undefined;

  if (lead.whatsapp_normalized) {
    const text = buildCloserOfferWaText({ firstName, closer, planName, planLines: ctx.planLines ?? [], link: ctx.packLink, bonoTexto: bono.vivo ? bono.texto : null });
    const res = await sendWhatsappText(lead.whatsapp_normalized, text, {
      kind: "trial_inscription_closer", channel: "setter", leadId,
    });
    waOk = res.ok;
    waReason = res.ok ? undefined : res.reason;
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: res.ok ? "system_message_sent" : "send_failed",
      author: "gelfis",
      content: res.ok
        ? `💬 Enlace de inscripción (pedido por ${closer || "el closer"}) enviado desde el número de la academia a ${lead.whatsapp_normalized}`
        : `💬 Falló el WhatsApp del enlace pedido por ${closer || "el closer"}: ${res.reason}`,
      metadata: { kind: "post_trial_followup", channel: "whatsapp", variant: "closer", reason: res.ok ? undefined : res.reason },
    });
    if (!res.ok && isCapFailure(res.reason)) {
      await stashPendingManualWa({
        sb, leadId, phone: lead.whatsapp_normalized, text,
        kind: "trial_inscription_closer", reason: res.reason ?? "unknown",
      }).catch(() => {});
    }
  }

  if (lead.email) {
    const emailRes = await sendTrialAttendedFollowupEmail(lead.email, {
      leadName: firstName || lead.name || "",
      language: "es",
      ctaUrl: ctx.packLink,
      packName: planName || ctx.packId || undefined,
      bonoFin: bono.vivo ? bono.texto : null,
      closerName: closer,
      planLines: ctx.planLines ?? [],
      sinClub: ctx.packId === "kids",
    });
    emailOk = emailRes.ok;
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: emailRes.ok ? "system_message_sent" : "send_failed",
      author: "gelfis",
      content: emailRes.ok
        ? `📧 Enlace de inscripción (pedido por ${closer || "el closer"}) enviado por email a ${lead.email}`
        : `📧 Falló el email del enlace pedido por ${closer || "el closer"}: ${emailRes.error ?? "unknown"}`,
      metadata: { kind: "post_trial_followup", channel: "email", variant: "closer" },
    });
  }

  return { waOk, emailOk, reason: waReason ?? (lead.whatsapp_normalized ? undefined : "no_whatsapp_on_lead") };
}


/**
 * ¿El lead ya recibió (o tiene en cola) el primer mensaje post-clase?
 * Caso Saurelis/Mar 2026-12-03: volver a pulsar "Asistió" después de la
 * oferta no debe mandar otro mensaje ni cancelar el recordatorio.
 */
async function postTrialInitialAlreadyHandled(sb: ReturnType<typeof supabaseAdmin>, leadId: string): Promise<boolean> {
  const { data: sent } = await sb
    .from("wa_delivery_tracking")
    .select("id")
    .eq("lead_id", leadId)
    .in("kind", ["trial_attended_initial", "trial_inscription_initial"])
    .gte("sent_at", new Date(Date.now() - 24 * 3600_000).toISOString())
    .limit(1);
  if ((sent?.length ?? 0) > 0) return true;
  const { data: pend } = await sb
    .from("post_trial_followups")
    .select("id, kind, context")
    .eq("lead_id", leadId)
    .is("sent_at", null)
    .is("cancelled_at", null);
  return (pend ?? []).some(r =>
    r.kind === "enviar_enlace" && (r.context as Record<string, unknown> | null)?.inicial === true);
}

/**
 * Flujo 2: lead asistió pero NO le enviamos enlace de pago.
 * Mandamos un mensaje motivacional y programamos la misma cadena
 * de follow-ups del cron post-trial-followups (usa el mismo flag
 * awaiting_payment_confirmation_since).
 */
export async function markTrialAttendedNoLink(leadId: string): Promise<void> {
  const sb = supabaseAdmin();
  const { data: leadRow } = await sb
    .from("leads")
    .select("whatsapp_normalized, trial_attended_at, meta")
    .eq("id", leadId)
    .maybeSingle();
  const lead = (leadRow ?? null) as {
    whatsapp_normalized: string | null; trial_attended_at: string | null; meta: unknown;
  } | null;

  const followupAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const existingMeta = (lead?.meta && typeof lead.meta === "object") ? lead.meta as Record<string, unknown> : {};

  await sb
    .from("leads")
    .update({
      status: "trial_attended",
      // Gelfis 2026-12-03: el plazo del bono cuenta desde la PRIMERA vez
      // que se marca "Asistió"; volver a pulsar no lo reinicia.
      trial_attended_at: lead?.trial_attended_at ?? new Date().toISOString(),
      next_contact_date: followupAt,
      meta: {
        ...existingMeta,
        [AWAITING_PAYMENT_KEY]: new Date().toISOString(),
        post_trial_flow: "no_link",
      },
    })
    .eq("id", leadId);

  // CRM Closer F2 (Gelfis 2026-11-25): rotación automática sin cadencia.
  await assignCloserPostTrial(leadId, "trial_attended").catch((e) =>
    console.warn("[markTrialAttendedNoLink] assignCloserPostTrial:", e instanceof Error ? e.message : e));

  try {
    const phone = lead?.whatsapp_normalized ?? null;
    if (phone) {
      const { error: cancelErr, count } = await sb
        .from("outbound_queue")
        .update({
          status: "failed_permanent",
          last_error: "Auto-cancelado: lead marcado attended (no-link); mensaje obsoleto",
          updated_at: new Date().toISOString(),
        }, { count: "exact" })
        .eq("phone_e164", phone)
        .eq("status", "queued")
        .neq("kind", "post_trial_followup");
      if (cancelErr) {
        console.warn(`[markTrialAttendedNoLink] no pude cancelar queued de ${phone}: ${cancelErr.message}`);
      } else if ((count ?? 0) > 0) {
        console.log(`[markTrialAttendedNoLink] cancelados ${count} mensajes obsoletos en cola para ${phone}`);
      }
    }
  } catch (e) {
    console.warn("[markTrialAttendedNoLink] cleanup queue exception:", e instanceof Error ? e.message : e);
  }

  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "gelfis",
    content: "Lead attended trial (no payment link sent). Mensaje post-clase programado en 15 min (se cancela si el profe envía la oferta).",
    metadata: { flow: "no_link", awaiting_payment: true },
  });

  if (await postTrialInitialAlreadyHandled(sb, leadId)) {
    await sb.from("lead_timeline").insert({
      lead_id: leadId, type: "agent_note", author: "system",
      content: "⏭️ \"Asistió\" repetido: el lead ya recibió (o tiene en cola) el mensaje post-clase; no se envía otro",
      metadata: { kind: "attended_duplicate_skipped" },
    });
    return;
  }

  // Gelfis 2026-12-03: el Msg 1 (WhatsApp + email) sale 15 min después
  // (cron post-trial-followups-24h → sendAttendedInitialMessages). Si el
  // profe envía la oferta antes, schedulePostTrialFollowup("enviar_enlace")
  // cancela este pendiente y el lead recibe un solo mensaje.
  const planUrl = `https://aprender-aleman.de/inscripciones?ref=${leadId}`;
  await schedulePostTrialFollowup({
    leadId,
    kind: "asistio_inicial",
    context: { planUrl },
    delayMs: 15 * 60 * 1000,
  }).catch(err => console.warn("[markTrialAttendedNoLink] schedule inicial error:", err));
}

/**
 * Msg 1 de "Asistió" (WhatsApp + email), enviado por el cron 15 min
 * después de marcar la asistencia. Programa el Msg 2 (+24 h) al terminar.
 * Copy aprobado por Gelfis 2026-12-03. Devuelve si salió algo.
 */
export async function sendAttendedInitialMessages(leadId: string, planUrlIn?: string): Promise<{ waOk: boolean; emailOk: boolean; reason?: string }> {
  const sb = supabaseAdmin();
  const { data: leadRow } = await sb
    .from("leads")
    .select("name, language, whatsapp_normalized, email, trial_attended_at")
    .eq("id", leadId)
    .maybeSingle();
  const lead = (leadRow ?? null) as {
    name: string | null; language: "es" | "de" | null;
    whatsapp_normalized: string | null; email: string | null; trial_attended_at: string | null;
  } | null;
  if (!lead) return { waOk: false, emailOk: false, reason: "lead_not_found" };
  {
    // Defensa: si mientras tanto le llegó la oferta, no mandar "Asistió".
    const { data: sent } = await sb.from("wa_delivery_tracking").select("id")
      .eq("lead_id", leadId).in("kind", ["trial_attended_initial", "trial_inscription_initial"])
      .gte("sent_at", new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1);
    if ((sent?.length ?? 0) > 0) return { waOk: false, emailOk: false, reason: "already_sent_24h" };
  }

  const firstName = (lead.name || "").split(/\s+/)[0] || "";
  const planUrl = planUrlIn ?? `https://aprender-aleman.de/inscripciones?ref=${leadId}`;
  const bono = bonoAccionRapida(lead.trial_attended_at);
  const bonoFin = bono.vivo ? bono.texto : null;

  let waOk = false;
  let waReason: string | undefined;
  if (lead.whatsapp_normalized) {
    const text = lead.language === "de"
      ? [
          `Hallo ${firstName} 🎉`,
          ``,
          `Danke für deine Probestunde! Dein Lehrer hat uns erzählt, dass sie super gelaufen ist.`,
          ``,
          `Hier siehst du die Pläne, wählst den passenden aus und schreibst dich ein:`,
          `👉 ${planUrl}`,
          ...(bono.vivo ? [
            ``,
            `🎁 *Bonus für schnell Entschlossene*`,
            `Wenn du dich bis *${new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(bono.fin)} Uhr* (Berliner Zeit) einschreibst, bekommst du zusätzlich:`,
            `✅ Eine zusätzliche Konversationsstunde mit deinem Lehrer, gratis`,
            `✅ Alle deine Stunden als Aufnahme, zum Wiederholen, wann du willst`,
            `✅ Die Serie der Akademie: 10 Kapitel, um mit Geschichten zu lernen`,
          ] : []),
          ``,
          `*Was passiert nach der Zahlung?*`,
          `1️⃣ Du bekommst sofort per E-Mail deine Zugangsdaten zur Plattform.`,
          `2️⃣ Dein Lehrer schreibt dir im Chat, um deine erste Stunde festzulegen.`,
          `3️⃣ Ab dem ersten Tag hast du SCHULE, mit deinen Lektionen und Übungen, und HANS, deinen Deutsch-Assistenten rund um die Uhr.`,
          ``,
          `Fragen, welcher Plan zu dir passt? Schreib mir hier, ich helfe dir 😊`,
          `— Stiv, Aprender-Aleman.de`,
        ].join("\n")
      : buildFollowupText("asistio_inicial", { firstName, planUrl, bonoFin });

    const res = await sendWhatsappText(lead.whatsapp_normalized, text, {
      kind: "trial_attended_initial",
      channel: "setter",
      leadId,
    });
    waOk = res.ok;
    waReason = res.ok ? undefined : res.reason;
    if (res.ok) {
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type: "system_message_sent",
        author: "gelfis",
        content: `💬 Mensaje post-clase enviado a ${lead.whatsapp_normalized} (sin enlace de pago)`,
        metadata: { kind: "post_trial_followup", channel: "whatsapp", flow: "no_link" },
      });
    } else {
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type: "send_failed",
        author: "gelfis",
        content: `💬 Falló el mensaje post-clase: ${res.reason}`,
        metadata: { kind: "post_trial_followup", channel: "whatsapp", flow: "no_link", reason: res.reason },
      });
      if (isCapFailure(res.reason)) {
        await stashPendingManualWa({
          sb, leadId, phone: lead.whatsapp_normalized, text,
          kind: "trial_attended_initial",
          reason: res.reason ?? "unknown",
        }).catch(() => {});
      }
    }
  }

  let emailOk = false;
  if (lead.email) {
    const emailRes = await sendTrialAttendedFollowupEmail(lead.email, {
      leadName: firstName || lead.name || "",
      language: "es",
      ctaUrl: planUrl,
      bonoFin,
    });
    emailOk = emailRes.ok;
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: emailRes.ok ? "system_message_sent" : "send_failed",
      author: "gelfis",
      content: emailRes.ok
        ? `📧 Email post-clase enviado a ${lead.email} (sin enlace de pago)`
        : `📧 Falló el email post-clase: ${emailRes.error ?? "unknown"}`,
      metadata: { kind: "post_trial_followup", channel: "email", flow: "no_link" },
    });
  }

  // Msg 2 (+24 h con jitter). schedulePostTrialFollowup reemplaza
  // cualquier pendiente del lead (el asistio_inicial ya está marcado sent).
  await schedulePostTrialFollowup({
    leadId,
    kind: "asistio",
    context: { planUrl },
  }).catch(err => console.warn("[sendAttendedInitialMessages] schedule +24h error:", err));

  return { waOk, emailOk, reason: waReason };
}

/**
 * markTrialAbsent — handler cuando el profe pulsa "No asistió".
 *
 * REGLA AUTHORING_RULES (Gelfis 2026-08-01): los handlers NUNCA envían
 * mensajes directamente. Este handler solo:
 *   1. Cambia el status a trial_absent.
 *   2. Autoasigna closer.
 *   3. Arranca chain4_absent con el flag reserva_prioritaria en metadata.
 *
 * El primer mensaje sale ~20 min después via chain-processor (step 1
 * de chain4_absent, variante deposit/nodeposit). La lag es deliberada
 * — el rescate a 20-30 min convierte mejor que el instantáneo (el
 * lead aún está en lo que le impidió venir) y coincide con la spec
 * del panel closer.
 */
export async function markTrialAbsent(leadId: string): Promise<void> {
  const sb = supabaseAdmin();

  const { data: leadRow } = await sb
    .from("leads")
    .select("name, language, whatsapp_normalized, email, reserva_prioritaria")
    .eq("id", leadId)
    .maybeSingle();
  const lead = (leadRow ?? null) as {
    name: string | null; language: "es" | "de" | null;
    whatsapp_normalized: string | null; email: string | null;
    reserva_prioritaria: boolean | null;
  } | null;

  // Idempotencia (caso Aglaya 2026-12-15): la profe pulsó "No asistió"
  // 4 veces y el lead recibió 4 veces el mismo WhatsApp. El marcado es
  // atómico: solo la primera llamada en 12 h "gana" (update condicional
  // con RETURNING); las repeticiones no envían nada ni re-agendan.
  const nowIso = new Date().toISOString();
  const windowIso = new Date(Date.now() - 12 * 3600_000).toISOString();
  const { data: won, error: wonErr } = await sb
    .from("leads")
    .update({
      status: "trial_absent",
      // Fuente de verdad para la métrica de asistencia (migration 063).
      trial_absent_at: nowIso,
      next_contact_date: null,
    })
    .eq("id", leadId)
    .or(`trial_absent_at.is.null,trial_absent_at.lt.${windowIso}`)
    .select("id");
  if (wonErr) throw new Error(`markTrialAbsent: ${wonErr.message}`);
  if (!won || won.length === 0) {
    console.info(`[markTrialAbsent] ${leadId} ya marcado como no-show en las últimas 12 h — sin reenvío`);
    return;
  }

  // CRM Closer F2 (Gelfis 2026-11-25): los no-shows entran por la misma
  // rotación al marcarse la ausencia.
  await assignCloserPostTrial(leadId, "trial_absent").catch((e) =>
    console.warn("[markTrialAbsent] assignCloserPostTrial:", e instanceof Error ? e.message : e));

  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "gelfis",
    content: "Lead did not attend trial — WA inmediato + chain4 desactivada (Gelfis 2026-11-15).",
  });

  // Copy Gelfis 2026-11-15 — Msg 1 "No asistió" (envío inmediato,
  // no esperamos los 20 min que usaba chain4). Enlace de reagenda +
  // puerta de salida educada.
  if (lead?.whatsapp_normalized) {
    const firstName = (lead.name || "").split(/\s+/)[0] || "";
    const baseUrl = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");
    const rescheduleUrl = `${baseUrl}/agendar/cuando?lead=${leadId}&from=no_show`;
    const text = [
      `Hola ${firstName} 👋`,
      ``,
      `No pudimos conectarnos contigo hoy en la clase.`,
      ``,
      `Sin problema — pasan cosas. Elige otra fecha aquí`,
      `y te mantenemos el espacio:`,
      `👉 ${rescheduleUrl}`,
      ``,
      `Si prefieres cancelar, dímelo por aquí y lo gestiono.`,
    ].join("\n");
    // Segunda red: dedupKey por lead y día (el guard de texto de
    // sendWhatsappText no ve este mensaje porque el timeline guarda un
    // resumen, no el cuerpo).
    const dedupKey = `trial_absent_initial:${leadId}:${nowIso.slice(0, 10)}`;
    const res = await sendWhatsappText(lead.whatsapp_normalized, text, {
      kind: "trial_absent_initial",
      channel: "setter",
      leadId,
      dedupKey,
    });
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type:    res.ok ? "system_message_sent" : "send_failed",
      author:  "gelfis",
      content: res.ok
        ? `💬 Msg "No asistió" enviado a ${lead.whatsapp_normalized}`
        : `💬 Falló Msg "No asistió": ${res.reason}`,
      metadata: {
        kind: "trial_absent_initial", channel: "whatsapp",
        reason: res.ok ? undefined : res.reason,
        wa_dedup_key: res.ok ? dedupKey : undefined,
      },
    });
    if (!res.ok && isCapFailure(res.reason)) {
      await stashPendingManualWa({
        sb, leadId, phone: lead.whatsapp_normalized, text,
        kind: "trial_absent_initial",
        reason: res.reason ?? "unknown",
      }).catch(() => {});
    }
  }

  // Gelfis 2026-11-15: chain4_absent desactivada. Follow-up único +24h
  // via post_trial_followups queue (dedup si lead responde/convierte).
  const baseUrlForQueue = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");
  await schedulePostTrialFollowup({
    leadId,
    kind: "no_asistio",
    context: { rescheduleUrl: `${baseUrlForQueue}/agendar/cuando?lead=${leadId}&from=no_show` },
  }).catch(err => console.warn("[markTrialAbsent] schedule followup error:", err));
  void lead?.reserva_prioritaria;
}

/**
 * Reagendar iniciado por el profesor desde /clasedeprueba (2026-07-24):
 *
 *   1. Cancela la clase de prueba scheduled/futura del lead (silencioso
 *      — sin enviar el mensaje de cancelación del endpoint standard, lo
 *      hacemos con un WA combinado abajo).
 *   2. Envía por WhatsApp un mensaje: cancelé tu clase, elige uno nuevo
 *      aquí <link>.
 *   3. Setea lead.status='rescheduling' — estado limbo hasta que el
 *      lead pase por /agendar/cuando (book-trial vuelve a
 *      status='trial_scheduled' automático).
 *
 * Whitelisted en whatsapp.ts como "trial_reschedule_link".
 * Returns { ok, reason? } — el caller decide qué hacer con el fallo.
 */
export async function sendRescheduleLinkMessage(
  leadId: string,
  opts?: {
    actorName?: string;
    /** "setter": copy "como hablamos, aquí te envío el enlace…" — el
     *  setter acaba de hablar con el lead por teléfono (Gelfis 2026-10-24).
     *  "closer": copy editable desde system_config (CRM Closer F4,
     *  clave closer_copy_reagenda — ver lib/config-copys.ts). */
    copy?: "setter" | "closer";
    /** Si true: no enviar por Evolution. Devolver waText + waLink para
     *  que el setter lo mande manualmente desde su WhatsApp Web (post-bans
     *  v5/v6, Gelfis 2026-11-14). El email fallback sigue activo. */
    manualWa?: boolean;
    /** Motivo elegido por el profe al pulsar "Reagendar" (Gelfis 2026-11-24).
     *  Cambia el mensaje al lead y queda en el historial y en la clase.
     *  `note` (motivo escrito de "no puedo dar la clase") NO viaja al lead. */
    teacherReason?: {
      reason: TeacherRescheduleReason;
      note?: string | null;
      teacherFirstName?: string | null;
    };
    /** Nombre de pila del closer: firma el copy y el email de rescate. */
    closerName?: string;
    /** true → NO programar el WhatsApp automático de +24h (el closer hace
     *  su propio seguimiento; Gelfis 2026-12-02). */
    skipAutoFollowup?: boolean;
  },
): Promise<{ ok: boolean; reason?: string; waSent?: boolean; emailSent?: boolean; pendingManual?: boolean; waText?: string; waLink?: string }> {
  const actorName = opts?.actorName ?? "teacher";
  const sb = supabaseAdmin();
  const { data: leadInfo } = await sb
    .from("leads")
    .select("name, whatsapp_normalized, email, language, goal, trial_attended_at, trial_absent_at")
    .eq("id", leadId)
    .maybeSingle();
  const linfo = leadInfo as {
    name: string | null; whatsapp_normalized: string | null;
    email: string | null; language: "es" | "de" | null;
    goal: string | null; trial_attended_at: string | null; trial_absent_at: string | null;
  } | null;
  // Caso 2026-09-09 (número sin WhatsApp, Evolution exists:false): el
  // link debe poder viajar por email como fallback — solo abortamos si
  // el lead no tiene NINGÚN canal.
  if (!linfo?.whatsapp_normalized && !linfo?.email) {
    return { ok: false, reason: "El lead no tiene WhatsApp ni email registrados." };
  }

  const nowIso = new Date().toISOString();
  const { data: currentTrial } = await sb
    .from("classes")
    .select("id, scheduled_at, teacher_id, google_calendar_event_id")
    .eq("lead_id", leadId)
    .eq("is_trial", true)
    .eq("status", "scheduled")
    .gte("scheduled_at", nowIso)
    .order("scheduled_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const trial = currentTrial as { id: string; scheduled_at: string; teacher_id: string | null; google_calendar_event_id: string | null } | null;
  const tr = opts?.teacherReason ?? null;
  const trNote = tr?.note?.trim() || null;
  if (trial) {
    const motivoTxt = tr
      ? ` — motivo: ${teacherRescheduleReasonLabel(tr.reason)}${trNote ? ` («${trNote}»)` : ""}`
      : "";
    await sb.from("classes")
      .update({
        status: "cancelled", updated_at: nowIso,
        ...(tr ? { notes_admin: `Reagendada por ${actorName} el ${nowIso.slice(0, 10)}${motivoTxt}` } : {}),
      })
      .eq("id", trial.id);
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type:    "status_change",
      author:  actorName,
      content: `🚫 Clase de prueba cancelada por reagendamiento (${actorName}) (${new Date(trial.scheduled_at).toLocaleString("es-ES", { timeZone: "Europe/Berlin" })} Berlín)${motivoTxt}`,
      metadata: {
        class_id: trial.id, kind: "trial_cancelled_for_reschedule", actor: actorName,
        ...(tr ? { reschedule_reason: tr.reason, reschedule_note: trNote } : {}),
      },
    });

    // Eliminar espejos de Google Calendar (central + profe). El helper
    // borra ambos y limpia las columnas — cubre teacher_gcal_event_id
    // que el deleteTrialEvent inline no tocaba (Gelfis 2026-09-02).
    {
      const { removeTeacherCalendarEvents } = await import("./teacher-calendar-sync");
      // AWAITED (fix Ricardo 2026-10-26): fire-and-forget muere congelado
      // en Vercel y el evento queda huérfano en el calendario del profe.
      await removeTeacherCalendarEvents([trial.id]).catch(() => {});
    }

    // Notificar al profesor in-app si el que reagenda NO es el propio profesor
    if (trial.teacher_id) {
      const { data: teacherRow } = await sb
        .from("teachers")
        .select("user_id")
        .eq("id", trial.teacher_id)
        .maybeSingle();
      const teacherUserId = (teacherRow as { user_id: string } | null)?.user_id;
      if (teacherUserId) {
        const leadName = (linfo.name || "").split(/\s+/)[0] || linfo.name || "Lead";
        const whenTxt = new Date(trial.scheduled_at).toLocaleString("es-ES", {
          timeZone: "Europe/Berlin", weekday: "short", day: "numeric", month: "short",
          hour: "2-digit", minute: "2-digit",
        });
        await sb.from("notifications").insert({
          user_id:  teacherUserId,
          type:     "class_cancelled",
          title:    `Clase de ${leadName} reagendada`,
          body:     `${actorName} reagendó la clase del ${whenTxt} (Berlín). El lead recibirá un link para elegir nuevo horario.`,
          link:     "/profesor/clasedeprueba",
          class_id: trial.id,
        }).then(() => {}, () => {});
      }
    }
  }

  // Setear status → rescheduling (nuevo enum value migration 087).
  // book-trial devuelve a 'trial_scheduled' cuando el lead reagenda.
  //
  // reschedule_state: source='teacher' + link_sent_at para que el cron
  // teacher-reschedule-followup dispare FU1 (+8h) y FU2 (+24h).
  const linkSentAt = new Date().toISOString();
  await sb.from("leads").update({
    status:             "rescheduling",
    trial_scheduled_at: null,
    next_contact_date:  null,
    reschedule_state: {
      phase:            "AWAITING_TEACHER_REBOOK",
      source:           "teacher",
      link_sent_at:     linkSentAt,
      started_at:       linkSentAt,
      followup2_sent_at: null,
    },
  }).eq("id", leadId);

  const firstName = (linfo.name || "").split(/\s+/)[0] || linfo.name || "";
  const baseUrl = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");
  const rescheduleUrl = `${baseUrl}/agendar/cuando?lead=${leadId}&from=teacher_reschedule`;
  // Rescate de no-show por el closer (Gelfis 2026-12-02): copy y email
  // propios, firmados por el closer.
  const isNoShowRescate = !!linfo.trial_absent_at && !linfo.trial_attended_at;
  const closerFirst = (opts?.closerName ?? "").trim().split(/\s+/)[0] || "tu asesor";

  // Copy Gelfis 2026-11-15 — Msg 1 "Reagendar" (profe/setter marca).
  // Tono corto, directo al link + cierre con dream outcome.
  // Desde 2026-11-24, si el profe indicó el motivo (y había una clase
  // futura que liberar), el lead recibe el copy de ese motivo.
  const waText = tr && trial
    ? buildTeacherRescheduleLeadMessage({
        reason:           tr.reason,
        leadFirstName:    firstName,
        teacherFirstName: tr.teacherFirstName ?? null,
        whenText:         formatBerlinFull(trial.scheduled_at, "es"),
        rescheduleUrl,
      })
    : opts?.copy === "closer" && isNoShowRescate
    ? await (async () => {
        const { getCloserRescateCopy, META_LABEL } = await import("./config-copys");
        return getCloserRescateCopy({
          nombre: firstName, enlace: rescheduleUrl, closer: closerFirst,
          meta: META_LABEL[linfo.goal ?? ""] ?? "tu meta con el alemán",
        });
      })()
    : opts?.copy === "closer"
    ? await (async () => {
        const { getCloserReagendaCopy } = await import("./config-copys");
        return getCloserReagendaCopy({ nombre: firstName, enlace: rescheduleUrl });
      })()
    : [
    `Hola ${firstName} 👋`,
    ``,
    `Tu clase quedó liberada. Elige nueva fecha aquí`,
    `y te mantenemos el espacio:`,
    `👉 ${rescheduleUrl}`,
    ``,
    `Mientras antes agendes, más pronto sales con`,
    `tu plan personalizado para alcanzar tus`,
    `objetivos con el alemán.`,
  ].join("\n");

  let waOk = false;
  let waReason: string | null = null;
  // Manual-WA (Gelfis 2026-11-14): el setter copia el texto y lo manda
  // desde su propio WhatsApp Web. No llamamos a Evolution.
  const manualWa = opts?.manualWa === true;
  let waLink: string | null = null;
  if (manualWa && linfo.whatsapp_normalized) {
    const phone = linfo.whatsapp_normalized.replace(/^\+/, "");
    waLink = `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(waText)}`;
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type:    "agent_note",
      author:  opts?.actorName ?? "setter",
      content: `✍️ Reagendamiento preparado para enviar manualmente por WhatsApp a ${linfo.whatsapp_normalized}`,
      metadata: { kind: "setter_wa_pending_manual", channel: "whatsapp" },
    });
  } else if (linfo.whatsapp_normalized) {
    const waRes = await sendWhatsappText(linfo.whatsapp_normalized, waText, {
      kind: "trial_reschedule_link",
      // El setter envía por su propio canal (número en warm-up).
      ...(opts?.copy === "setter" ? { channel: "setter" as const } : {}),
      leadId,
    });
    waOk = waRes.ok;
    waReason = waRes.ok ? null : (waRes.reason ?? "unknown");
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type:    waRes.ok ? "system_message_sent" : "send_failed",
      author:  "gelfis",
      content: waRes.ok
        ? `💬 Reagendamiento enviado a ${linfo.whatsapp_normalized} — lead pasa a 'rescheduling'`
        : `💬 Falló envío del link reagendar: ${waReason}`,
      metadata: { kind: "trial_reschedule_link", channel: "whatsapp", reason: waReason ?? undefined },
    });
    if (!waRes.ok && isCapFailure(waReason ?? undefined)) {
      await stashPendingManualWa({
        sb, leadId, phone: linfo.whatsapp_normalized, text: waText,
        kind: "trial_reschedule_link",
        reason: waReason ?? "unknown",
      }).catch(() => {});
    }
  }

  // Fallback a email si el WA falló o no hay número (caso 2026-09-09:
  // número sin cuenta de WhatsApp — la clase ya está cancelada y el
  // lead en 'rescheduling', así que el link TIENE que llegarle).
  // En flujo manual: el email SIEMPRE se envía automático (respaldo
  // por si el setter no llega a mandar el WA).
  let emailOk = false;
  if ((!waOk || manualWa) && linfo.email) {
    try {
      const { sendTrialCancelledEmail, sendRaw } = await import("./email/send");
      // Con motivo del profe (Gelfis 2026-11-27): el email lleva el mismo
      // mensaje que el WhatsApp de ese motivo. Sin motivo → el genérico.
      const res = tr && trial
        ? await (async () => {
            const { renderTeacherRescheduleEmail } = await import("./email/templates/trial-teacher-reschedule");
            const m = renderTeacherRescheduleEmail({
              reason:           tr.reason,
              leadName:         firstName,
              teacherFirstName: tr.teacherFirstName ?? null,
              whenText:         formatBerlinFull(trial.scheduled_at, "es"),
              rescheduleUrl,
            });
            return sendRaw(linfo.email!, m.subject, m.html, m.text);
          })()
        : opts?.copy === "closer" && isNoShowRescate
        ? await (async () => {
            const { renderTrialRescue } = await import("./email/templates/trial-rescue");
            const { META_LABEL } = await import("./config-copys");
            const m = renderTrialRescue({
              leadName: firstName, closerName: closerFirst,
              meta: META_LABEL[linfo.goal ?? ""] ?? "tu meta con el alemán",
              rescheduleUrl,
            });
            return sendRaw(linfo.email!, m.subject, m.html, m.text);
          })()
        : await sendTrialCancelledEmail(linfo.email, {
            leadName: firstName,
            language: linfo.language === "de" ? "de" : "es",
            rescheduleUrl,
          });
      emailOk = res.ok;
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type:    res.ok ? "system_message_sent" : "send_failed",
        author:  "gelfis",
        content: res.ok
          ? `📧 Link de reagendar enviado por email a ${linfo.email} (fallback — WA: ${waReason ?? "sin número"})`
          : `📧 Falló también el email del link reagendar: ${"error" in res ? res.error : "unknown"}`,
        metadata: { kind: "trial_reschedule_link", channel: "email" },
      });
    } catch (e) {
      console.error("[sendRescheduleLinkMessage] email fallback failed:", e);
    }
  }

  // Cancelar cualquier cadena activa (el lead está reagendando, no necesita más follow-ups)
  await cancelActiveChain(leadId, "reschedule")
    .catch(err => console.warn("[sendRescheduleLinkMessage] cancelActiveChain error:", err));

  // Gelfis 2026-11-15: agendar follow-up +24h "reagendar" en la cola nueva.
  // Si el lead eligió nueva fecha, el cron detectará reply/booking y cancelará.
  if (!opts?.skipAutoFollowup) {
    await schedulePostTrialFollowup({
      leadId,
      kind: "reagendar",
      context: { rescheduleUrl },
    }).catch(err => console.warn("[sendRescheduleLinkMessage] schedule followup error:", err));
  }

  if (manualWa) {
    return {
      ok: true,
      waSent: false,
      emailSent: emailOk,
      pendingManual: !!waLink,
      waText,
      waLink: waLink ?? undefined,
    };
  }
  if (waOk || emailOk) return { ok: true, waSent: waOk, emailSent: emailOk };
  const noWa = !linfo.whatsapp_normalized;
  const waMsg = /exists.*false|http_400/i.test(waReason ?? "")
    ? "el número no tiene cuenta de WhatsApp"
    : `WhatsApp falló (${waReason ?? "sin número"})`;
  return {
    ok: false,
    reason: `No se pudo enviar el link: ${noWa ? "sin número de WhatsApp" : waMsg}` +
            (linfo.email ? " y el email también falló." : " y el lead no tiene email."),
  };
}

/**
 * Reagendar una Sesión de Plan-Alemán (videollamada con closer).
 *
 * Gemelo de sendRescheduleLinkMessage pero para sesiones del closer:
 *   1. Cancela la sesión actual (classes con sesion_closer_id).
 *   2. Elimina evento de Google Calendar del closer.
 *   3. Envía WA con link a /sesion-plan/funnel para re-agendar.
 *   4. Cancela cadenas activas.
 *
 * El funnel hace upsert por email/WhatsApp — el lead no se duplica.
 */
export async function sendSesionRescheduleLinkMessage(
  leadId: string,
  opts?: {
    actorName?: string;
    /** "setter": copy "como hablamos…" — el setter acaba de llamar al lead. */
    copy?: "setter";
    /** Closer (Gelfis 2026-12-02): no enviar el WhatsApp — devolver el
     *  texto y el enlace wa.me para que el closer lo envíe a mano. */
    manualWa?: boolean;
  },
): Promise<{ ok: boolean; reason?: string; waSent?: boolean; emailSent?: boolean; waText?: string; waLink?: string }> {
  const actorName = opts?.actorName ?? "closer";
  const sb = supabaseAdmin();

  const { data: leadInfo } = await sb
    .from("leads")
    .select("name, whatsapp_normalized")
    .eq("id", leadId)
    .maybeSingle();
  const linfo = leadInfo as { name: string | null; whatsapp_normalized: string | null } | null;
  if (!linfo?.whatsapp_normalized) return { ok: false, reason: "no_whatsapp" };

  const nowIso = new Date().toISOString();
  const { data: currentSesion } = await sb
    .from("classes")
    .select("id, scheduled_at, sesion_closer_id, closer_gcal_event_id")
    .eq("lead_id", leadId)
    .not("sesion_closer_id", "is", null)
    .eq("status", "scheduled")
    .gte("scheduled_at", nowIso)
    .order("scheduled_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const sesion = currentSesion as {
    id: string; scheduled_at: string;
    sesion_closer_id: string | null; closer_gcal_event_id: string | null;
  } | null;

  if (sesion) {
    await sb.from("classes")
      .update({ status: "cancelled", updated_at: nowIso })
      .eq("id", sesion.id);
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type:    "status_change",
      author:  actorName,
      content: `🚫 Sesión de plan cancelada por reagendamiento (${actorName}) (${new Date(sesion.scheduled_at).toLocaleString("es-ES", { timeZone: "Europe/Berlin" })} Berlín)`,
      metadata: { class_id: sesion.id, kind: "sesion_cancelled_for_reschedule", actor: actorName },
    });

    if (sesion.closer_gcal_event_id && sesion.sesion_closer_id) {
      const { deleteSesionEventForCloser } = await import("./closer-calendar-sync");
      deleteSesionEventForCloser(sesion.sesion_closer_id, sesion.closer_gcal_event_id).catch(() => {});
    }

    // Aviso al closer asignado del cancel (Gelfis 2026-08-19). No
    // tenemos user_id del actor aquí — solo el nombre; el helper no
    // puede filtrar por identidad. Aceptable: si el closer se cancela
    // a sí mismo, recibe un email confirmando lo que acaba de hacer.
    const { notifyCloserSesionChanged } = await import("./assignee-notifications");
    void notifyCloserSesionChanged({
      sesionId:     sesion.id,
      kind:         "cancelled",
      previousDate: sesion.scheduled_at,
      actorUserId:  null,
      actorLabel:   `${actorName} (via link reagenda)`,
    });
  }

  await sb.from("leads").update({
    sesion_plan_at: null,
  }).eq("id", leadId);

  const firstName = (linfo.name || "").split(/\s+/)[0] || linfo.name || "";
  const baseUrl = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");
  const sesionUrl = `${baseUrl}/sesion-plan/funnel`;

  const waText = opts?.copy === "setter"
    ? `¡Hola ${firstName}! 👋\n\nComo hablamos, aquí te envío el enlace para que reagendes tu sesión de plan de alemán — eliges tu nuevo horario en un momento:\n\n👉 ${sesionUrl}\n\nEs una videollamada de 25 minutos donde veremos tu plan personalizado. Avísame cuando lo tengas. 😊\n\n— Aprender-Aleman.de`
    : sesion
    ? `¡Hola ${firstName}! 👋\n\nHe cancelado tu sesión de plan actual. Puedes elegir un nuevo horario con este enlace:\n\n👉 ${sesionUrl}\n\nEs una videollamada de 25 minutos donde veremos tu plan personalizado de alemán. Avísame cuando hayas elegido tu nuevo horario. 😊\n\n— Aprender-Aleman.de`
    : `¡Hola ${firstName}! 👋\n\nTe comparto el enlace para agendar tu sesión de plan de alemán — eliges tu horario en un momento:\n\n👉 ${sesionUrl}\n\nEs una videollamada de 25 minutos donde veremos tu plan personalizado. 😊\n\n— Aprender-Aleman.de`;

  if (opts?.manualWa) {
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type:    "agent_note",
      author:  actorName,
      content: `✍️ Reagendamiento de sesión preparado para enviar manualmente por WhatsApp a ${linfo.whatsapp_normalized}`,
      metadata: { kind: "closer_wa_pending_manual", variant: "sesion_reschedule" },
    });
    await cancelActiveChain(leadId, "sesion_reschedule")
      .catch(err => console.warn("[sendSesionRescheduleLinkMessage] cancelActiveChain error:", err));
    return {
      ok: true, waSent: false, emailSent: false, waText,
      waLink: `https://api.whatsapp.com/send?phone=${linfo.whatsapp_normalized.replace(/^\+/, "")}&text=${encodeURIComponent(waText)}`,
    };
  }

  const waRes = await sendWhatsappText(linfo.whatsapp_normalized, waText, {
    kind: "sesion_reschedule_link",
    // El setter envía por su propio canal (número en warm-up).
    ...(opts?.copy === "setter" ? { channel: "setter" as const } : {}),
    leadId,
  });
  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type:    waRes.ok ? "system_message_sent" : "send_failed",
    author:  actorName,
    content: waRes.ok
      ? `💬 Reagendamiento de sesión enviado a ${linfo.whatsapp_normalized}`
      : `💬 Falló envío del link reagendar sesión: ${waRes.reason ?? "unknown"}`,
    metadata: { kind: "sesion_reschedule_link", channel: "whatsapp" },
  });

  await cancelActiveChain(leadId, "sesion_reschedule")
    .catch(err => console.warn("[sendSesionRescheduleLinkMessage] cancelActiveChain error:", err));

  return waRes.ok
    ? { ok: true, waSent: true, emailSent: false }
    : { ok: false, reason: waRes.reason ?? "send_failed", waSent: false, emailSent: false };
}

/**
 * Flujo 3b: lead asistió pero tiene una objeción (precio, pensarlo,
 * pareja/familia, tiempo). Arranca la cadena chain3_obj_* correspondiente.
 */
export async function markTrialAttendedWithObjection(
  leadId: string,
  chip: ObjectionChip,
): Promise<void> {
  const sb = supabaseAdmin();

  const { data: metaRow } = await sb
    .from("leads")
    .select("meta")
    .eq("id", leadId)
    .maybeSingle();
  const existingMeta = (metaRow?.meta && typeof metaRow.meta === "object") ? metaRow.meta as Record<string, unknown> : {};

  await sb
    .from("leads")
    .update({
      status: "trial_attended",
      trial_attended_at: new Date().toISOString(),
      meta: {
        ...existingMeta,
        [AWAITING_PAYMENT_KEY]: new Date().toISOString(),
        post_trial_flow: "objection",
        objection_chip: chip,
      },
    })
    .eq("id", leadId);

  // CRM Closer F2 (Gelfis 2026-11-25): rotación automática sin cadencia.
  await assignCloserPostTrial(leadId, "trial_attended").catch((e) =>
    console.warn("[markTrialAttendedWithObjection] assignCloserPostTrial:", e instanceof Error ? e.message : e));

  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "teacher",
    content: `Lead asistió a trial con objeción: ${chip}`,
    metadata: { kind: "trial_attended_objection", chip },
  });

  const chainType = OBJECTION_CHIP_TO_CHAIN[chip];
  await startChain(leadId, chainType, { objection_chip: chip }, { objectionChip: chip, bypassGateOnStart: true })
    .catch(err => console.warn("[markTrialAttendedWithObjection] startChain error:", err));
}
