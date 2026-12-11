/**
 * post-trial-followups — Gelfis 2026-11-15
 *
 * Cola de +24h follow-ups post-trial. Una acción del profe = una fila.
 *
 * Reglas:
 *  - Al agendar una fila, cancelamos cualquier otra pendiente del mismo
 *    lead (reemplaza — cada nueva acción sustituye a la anterior).
 *  - La fila se cancela si el lead responde (lead_message_received en
 *    timeline > reference_at), convierte (status=converted), o el profe
 *    marca otra acción.
 *  - due_at tiene jitter ±15 min desde reference_at+24h para suavizar
 *    picos (anti-ban).
 */

import { supabaseAdmin } from "./supabase";

export type FollowupKind = "asistio" | "no_asistio" | "reagendar" | "enviar_enlace" | "asistio_inicial";

const FOLLOWUP_BASE_MS = 24 * 60 * 60 * 1000;    // 24h
const FOLLOWUP_JITTER_MS = 15 * 60 * 1000;        // ±15 min

function computeDueAt(ref: Date = new Date()): string {
  const jitter = Math.round((Math.random() * 2 - 1) * FOLLOWUP_JITTER_MS);
  return new Date(ref.getTime() + FOLLOWUP_BASE_MS + jitter).toISOString();
}

/**
 * Cancela toda fila pendiente de follow-up para este lead.
 * Devuelve el número de filas afectadas.
 */
export async function cancelPendingFollowups(
  leadId: string,
  reason: string,
  /** Solo estos tipos (por defecto, todos). */
  kinds?: FollowupKind[],
): Promise<number> {
  const sb = supabaseAdmin();
  let q = sb
    .from("post_trial_followups")
    .update({
      cancelled_at: new Date().toISOString(),
      cancelled_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("lead_id", leadId)
    .is("cancelled_at", null)
    .is("sent_at", null);
  if (kinds?.length) q = q.in("kind", kinds);
  const { data, error } = await q.select("id");
  if (error) {
    console.warn("[post-trial-followups] cancel error:", error.message);
    return 0;
  }
  return data?.length ?? 0;
}

/**
 * Agenda un follow-up a +24h (con jitter). Primero cancela los
 * pendientes del mismo lead (reemplaza).
 */
export async function schedulePostTrialFollowup(opts: {
  leadId: string;
  kind: FollowupKind;
  context?: Record<string, unknown>;
  /** Retraso exacto en ms (sin jitter). Por defecto +24 h con jitter ±15 min. */
  delayMs?: number;
}): Promise<{ ok: boolean; id?: string; dueAt?: string; reason?: string }> {
  const sb = supabaseAdmin();

  await cancelPendingFollowups(opts.leadId, `replaced_by:${opts.kind}`);

  const now = new Date();
  const row = {
    lead_id: opts.leadId,
    kind: opts.kind,
    due_at: opts.delayMs != null ? new Date(now.getTime() + opts.delayMs).toISOString() : computeDueAt(now),
    reference_at: now.toISOString(),
    context: opts.context ?? {},
  };
  const { data, error } = await sb
    .from("post_trial_followups")
    .insert(row)
    .select("id, due_at")
    .maybeSingle();
  if (error || !data) {
    console.error("[post-trial-followups] schedule error:", error?.message);
    return { ok: false, reason: error?.message ?? "insert_failed" };
  }
  return { ok: true, id: (data as { id: string }).id, dueAt: (data as { due_at: string }).due_at };
}

/**
 * ¿El lead respondió por WhatsApp después de reference_at?
 * Si sí, el follow-up queda obsoleto.
 */
export async function leadRepliedSince(leadId: string, since: string): Promise<boolean> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from("lead_timeline")
    .select("id")
    .eq("lead_id", leadId)
    .eq("type", "lead_message_received")
    .gt("timestamp", since)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

/**
 * Fin real del Bono de Acción Rápida: 48 h después de la clase de prueba
 * (trial_attended_at), no del envío del enlace. Sin fecha de asistencia
 * se toma "ahora" (el enlace se envía al terminar la clase).
 * Texto en hora de Berlín: "jueves 4 de diciembre a las 18:30".
 */
export function bonoAccionRapida(trialAttendedAt: string | null | undefined, now: number = Date.now()): {
  vivo: boolean; fin: Date; texto: string;
} {
  const base = trialAttendedAt ? Date.parse(trialAttendedAt) : NaN;
  const fin = new Date((Number.isFinite(base) ? base : now) + 48 * 3_600_000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("es-ES", {
      timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(fin).map(p => [p.type, p.value]),
  ) as Record<string, string>;
  const texto = `${parts.weekday} ${parts.day} de ${parts.month} a las ${parts.hour}:${parts.minute}`;
  return { vivo: fin.getTime() > now, fin, texto };
}

/**
 * Copies de los 4 Msg 2 (+24h). Alineados con los Msg 1 ya desplegados
 * en lib/admin-actions.ts + cron/send-trial-notifications. Gelfis 2026-11-15.
 */
export function buildFollowupText(kind: FollowupKind, args: {
  firstName: string;
  rescheduleUrl?: string;
  planUrl?: string;
  /** enviar_enlace: texto del fin del bono, o null si ya venció. */
  bonoFin?: string | null;
  /** enviar_enlace: nombre del plan ofrecido, si se conoce. */
  planName?: string;
}): string {
  const name = args.firstName || "";
  switch (kind) {
    case "asistio_inicial": {
      // Msg 1 de "Asistió" (sale 15 min después de marcar). Copy aprobado
      // por Gelfis 2026-12-03. Versión DE en lib/admin-actions.ts.
      const url = args.planUrl ?? "https://aprender-aleman.de/inscripciones";
      return [
        `Hola ${name} 🎉`,
        ``,
        `¡Gracias por tu clase de prueba! Tu profe nos cuenta que fue muy bien.`,
        ``,
        `Aquí puedes ver los planes, elegir el que mejor te encaja e inscribirte:`,
        `👉 ${url}`,
        ...(args.bonoFin ? [
          ``,
          `🎁 *Bono de Acción Rápida*`,
          `Si te inscribes antes del *${args.bonoFin}* (hora de Berlín), te llevas además:`,
          `✅ Una clase extra de conversación con tu profe, gratis`,
          `✅ Todas tus clases grabadas, para repasarlas cuando quieras`,
          `✅ La Serie de la academia: 10 capítulos para aprender con historias`,
        ] : []),
        ``,
        `*¿Qué pasa después del pago?*`,
        `1️⃣ Al momento recibes por correo tus accesos a la plataforma.`,
        `2️⃣ Tu profe te escribe por el chat para fijar tu primera clase.`,
        `3️⃣ Desde el primer día tienes SCHULE, con tus lecciones y ejercicios, y HANS, tu asistente de alemán 24/7.`,
        ``,
        `¿Dudas sobre qué plan elegir? Escríbeme por aquí y te ayudo 😊`,
        `— Stiv, Aprender-Aleman.de`,
      ].join("\n");
    }

    case "asistio": {
      // Msg 2 de "Asistió" (+24 h). Copy aprobado por Gelfis 2026-12-03:
      // fecha real de fin del bono; variante sin bono si ya venció.
      const url = args.planUrl ?? "https://aprender-aleman.de/inscripciones";
      if (args.bonoFin) {
        return [
          `Hola ${name} 👋`,
          ``,
          `Te recuerdo que tu 🎁 *Bono de Acción Rápida* vence el *${args.bonoFin}* (hora de Berlín): clase extra de conversación, todas tus clases grabadas y la Serie de la academia.`,
          ``,
          `Aquí puedes elegir tu plan e inscribirte:`,
          `👉 ${url}`,
          ``,
          `Al pagar recibes tus accesos al momento y tu profe te escribe para fijar la primera clase.`,
          ``,
          `¿Dudas sobre qué plan te encaja? Dímelo y te ayudo a elegir en 2 minutos 🙌`,
          `— Stiv`,
        ].join("\n");
      }
      return [
        `Hola ${name} 👋`,
        ``,
        `Si quieres seguir con tu alemán, aquí puedes elegir tu plan e inscribirte:`,
        `👉 ${url}`,
        ``,
        `Al pagar recibes tus accesos al momento y tu profe te escribe para fijar la primera clase.`,
        ``,
        `Si tienes dudas sobre qué plan te encaja, dímelo y lo vemos juntos 🙌`,
        `— Stiv`,
      ].join("\n");
    }

    case "no_asistio":
      return [
        `Hola ${name} 👋`,
        ``,
        `¿Seguimos con la clase de prueba de alemán?`,
        ``,
        `Es gratis, dura 40 min y sales con un plan`,
        `personalizado para alcanzar tus objetivos con`,
        `el alemán.`,
        ``,
        `Agenda la que te venga bien:`,
        `👉 ${args.rescheduleUrl ?? ""}`,
        ``,
        `Si ya no te interesa, dime y cerramos sin problema 🙌`,
      ].join("\n");

    case "reagendar":
      return [
        `Hola ${name} 👋`,
        ``,
        `Vi que aún no has elegido fecha para tu clase.`,
        ``,
        `Todavía tienes el espacio reservado. Agenda`,
        `cuando te venga bien:`,
        `👉 ${args.rescheduleUrl ?? ""}`,
        ``,
        `¿Hay algo que pueda resolverte? Dime por aquí 🙌`,
      ].join("\n");

    case "enviar_enlace": {
      // Copy aprobado por Gelfis 2026-12-03: bono real (sin valor en €),
      // fecha real de vencimiento y qué pasa después del pago.
      const url = args.planUrl ?? "https://aprender-aleman.de/inscripciones";
      if (args.bonoFin) {
        return [
          `Hola ${name} 👋`,
          ``,
          `Tu enlace de inscripción sigue activo:`,
          `👉 ${url}`,
          ``,
          `Te recuerdo que tu 🎁 *Bono de Acción Rápida* vence el *${args.bonoFin}* (hora de Berlín): clase extra de conversación, todas tus clases grabadas y la Serie de la academia.`,
          ``,
          `Al pagar recibes tus accesos al momento y tu profe te escribe para fijar la primera clase.`,
          ``,
          `Si algo te frena (el precio, los horarios, cómo funciona el pago…), dímelo y lo resolvemos en 2 minutos 🙌`,
          `— Stiv`,
        ].join("\n");
      }
      return [
        `Hola ${name} 👋`,
        ``,
        args.planName
          ? `Tu enlace de inscripción sigue activo por si quieres empezar con tu plan *${args.planName}*:`
          : `Tu enlace de inscripción sigue activo por si quieres empezar con tu plan:`,
        `👉 ${url}`,
        ``,
        `Al pagar recibes tus accesos al momento y tu profe te escribe para fijar la primera clase.`,
        ``,
        `Si algo te frena, dímelo por aquí y lo vemos juntos 🙌`,
        `— Stiv`,
      ].join("\n");
    }
  }
}

/**
 * Kind de WhatsApp (whitelist ALLOWED_WA_KINDS) por tipo de follow-up.
 */
export function waKindFor(kind: FollowupKind): string {
  switch (kind) {
    case "asistio":       return "trial_asistio_fu24h";
    case "no_asistio":    return "trial_absent_fu24h";
    case "reagendar":     return "trial_reagendar_fu24h";
    case "enviar_enlace": return "trial_inscription_fu24h";
    case "asistio_inicial": return "trial_attended_initial";
  }
}
