/**
 * Motor de cadenas de mensajes post-trial.
 *
 * Funciones principales:
 *   startChain()        — inicia una cadena nueva (cierra la anterior si existe)
 *   cancelActiveChain() — cierra la cadena activa de un lead
 *   pauseChain()        — pausa la cadena activa por 24h (lead respondió)
 *   advanceChain()      — ejecuta el siguiente step de una cadena
 *   hasLeadPaid()       — checa si el lead tiene un pago post-trial
 */

import { supabaseAdmin } from "./supabase";
import { sendWhatsappText, sendWhatsappAudio } from "./whatsapp";
import { renderTemplate } from "./message-stats";
import { resolveChainVariables, isBonusAlive } from "./chain-variables";
import { pickTestimonial, markTestimonialSent, fetchTestimonialAudio } from "./audio-testimonials";
import { ensureDirectChat, sendMessage } from "./chat";
import {
  CHAIN_DEFINITIONS,
  type ChainType,
  type ChainStep,
  type CloserTaskDef,
  type ObjectionChip,
  OBJECTION_CHIP_TO_CHAIN,
} from "./chain-definitions";

type SupabaseClient = ReturnType<typeof supabaseAdmin>;

// ── Start a new chain ──────────────────────────────────────────────────

export async function startChain(
  leadId: string,
  chainType: ChainType,
  metadata: Record<string, unknown> = {},
  opts?: {
    objectionChip?: ObjectionChip;
    skipFirstStep?: boolean;
    /**
     * Marca la chain para que su PRIMER envío ignore el send-window
     * gate (09-21 Berlin, sin domingos). El flag se auto-limpia después
     * del primer envío exitoso — steps subsiguientes respetan el gate.
     *
     * Uso: endpoints donde un humano (profe, closer, admin) dispara la
     * chain al marcar una acción. Regla del negocio (Gelfis 2026-08-23):
     * "Stiv no envía mensajes automáticos los domingos, PERO si alguien
     * marca una acción, la chain debe salir en el momento aunque sea
     * fin de semana o fuera de horario."
     */
    bypassGateOnStart?: boolean;
  },
): Promise<string | null> {
  const sb = supabaseAdmin();
  const def = CHAIN_DEFINITIONS[chainType];
  if (!def || def.steps.length === 0) {
    // Definición mal formada o chainType desconocido → dejar rastro
    // en timeline para no volar ciego (bug Renny 2026-08-31: no vimos
    // por qué la chain no aparecía sin logs de Vercel).
    try {
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type:    "send_failed",
        author:  "system",
        content: `startChain fallo: definicion invalida para chain_type='${chainType}'`,
        metadata: { kind: "chain_start_failed", chain_type: chainType, reason: "invalid_definition" },
      });
    } catch { /* best-effort */ }
    return null;
  }

  // Close any active chain for this lead
  await cancelActiveChain(leadId, "new_chain");

  const firstStep = def.steps[0];
  const nextFireAt = new Date(Date.now() + firstStep.delayMs).toISOString();

  // Inyectar flag en metadata si es acción humana (consumido en advanceChain).
  const chainMetadata: Record<string, unknown> = opts?.bypassGateOnStart
    ? { ...metadata, bypass_gate_on_start: true }
    : metadata;

  const { data, error } = await sb
    .from("lead_chains")
    .insert({
      lead_id: leadId,
      chain_type: chainType,
      objection_chip: opts?.objectionChip ?? null,
      current_step: 0,
      next_fire_at: opts?.skipFirstStep ? null : nextFireAt,
      metadata: chainMetadata,
    })
    .select("id")
    .single();

  if (error) {
    console.error(`[chain-engine] startChain error for lead ${leadId}:`, error.message);
    // Rastro visible en timeline — con console.warn quedaba invisible
    // (bug Renny 2026-08-31). Ahora sí aparece en el detalle del lead
    // y el cron messaging-audit-daily puede alertarlo.
    try {
      await sb.from("lead_timeline").insert({
        lead_id: leadId,
        type:    "send_failed",
        author:  "system",
        content: `startChain fallo (${chainType}): ${error.message}`,
        metadata: {
          kind:       "chain_start_failed",
          chain_type: chainType,
          reason:     "insert_error",
          error:      error.message,
        },
      });
    } catch { /* best-effort */ }
    return null;
  }

  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "status_change",
    author: "system",
    content: `Cadena iniciada: ${def.label}${opts?.objectionChip ? ` (chip: ${opts.objectionChip})` : ""}`,
    metadata: { kind: "chain_started", chain_type: chainType, chain_id: data.id },
  });

  if (firstStep.delayMs === 0 && !opts?.skipFirstStep) {
    const chainRow: ChainRow = {
      id: data.id,
      lead_id: leadId,
      chain_type: chainType,
      objection_chip: opts?.objectionChip ?? null,
      current_step: 0,
      started_at: new Date().toISOString(),
      next_fire_at: nextFireAt,
      paused_until: null,
      last_auto_sent_at: null,
      metadata: chainMetadata,
    };
    await advanceChain(chainRow).catch((err) =>
      console.error(`[chain-engine] instant advance error for chain ${data.id}:`, err),
    );
  }

  return data.id;
}

// ── Cancel active chain ────────────────────────────────────────────────

export async function cancelActiveChain(
  leadId: string,
  reason: string,
): Promise<boolean> {
  const sb = supabaseAdmin();
  // La cadena de bienvenida (welcome_week) es POST-conversión: un pago
  // confirmado/recibido/reconciliado después de convertir no debe cerrarla
  // (caso Zulma 2026-10-10: se canceló a los 6 min y perdía los 5 mensajes).
  // Solo la cierra una cadena nueva o una baja/cancelación explícita.
  const paymentReasons = ["payment_confirmed", "payment_received", "converted_stripe_auto", "converted_started_welcome_week"];
  let q = sb
    .from("lead_chains")
    .update({
      completed_at: new Date().toISOString(),
      cancel_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq("lead_id", leadId)
    .is("completed_at", null);
  if (paymentReasons.includes(reason)) q = q.neq("chain_type", "welcome_week");
  const { data, error } = await q.select("id, chain_type").maybeSingle();

  if (error) {
    console.error(`[chain-engine] cancelActiveChain error:`, error.message);
    return false;
  }
  if (data) {
    await sb.from("lead_timeline").insert({
      lead_id: leadId,
      type: "status_change",
      author: "system",
      content: `Cadena cerrada: ${reason}`,
      metadata: { kind: "chain_cancelled", chain_id: data.id, chain_type: data.chain_type, reason },
    });
    return true;
  }
  return false;
}

// ── Pause chain (lead replied) ─────────────────────────────────────────

export async function pauseChain(
  leadId: string,
  durationMs: number = 24 * 3_600_000,
): Promise<boolean> {
  const sb = supabaseAdmin();
  const pauseUntil = new Date(Date.now() + durationMs).toISOString();
  const { data } = await sb
    .from("lead_chains")
    .update({ paused_until: pauseUntil, updated_at: new Date().toISOString() })
    .eq("lead_id", leadId)
    .is("completed_at", null)
    .select("id");

  return (data ?? []).length > 0;
}

/**
 * Silencia TODOS los envíos automáticos al lead hasta `pauseUntil`:
 *   - Pausa la chain activa (via pauseChain arriba)
 *   - Setea leads.ai_paused_until → los crons que lo respetan skip:
 *     trial-reminders-*, teacher-reschedule-followup, sesion-notifications,
 *     diagnostico-followups (tras el fix 2026-08-14), chain-processor
 *     (advanceChain lee ai_paused_until desde este mismo commit).
 *
 * Uso: cuando el lead agenda una sesión de plan-alemán, evita que le lleguen
 * mensajes de otras cadenas (chain1, chain8x) o del drip diagnóstico
 * mientras espera su sesión (+ 24h de gracia post-sesión).
 *
 * Gelfis 2026-08-14 — Opción B del análisis "garantía anti-bombardeo".
 */
export async function pauseAllOutbound(
  leadId: string,
  pauseUntil: Date,
): Promise<void> {
  const sb = supabaseAdmin();
  const ms = pauseUntil.getTime() - Date.now();
  if (ms <= 0) return;

  // 1. Pausa chains del motor
  await pauseChain(leadId, ms);

  // 2. Setea ai_paused_until en el lead — solo si el actual es menor
  //    (no acortar una pausa manual del admin que ya expira más tarde).
  const { data: cur } = await sb
    .from("leads")
    .select("ai_paused_until")
    .eq("id", leadId)
    .maybeSingle();
  const curTs = (cur as { ai_paused_until: string | null } | null)?.ai_paused_until;
  const curMs = curTs ? new Date(curTs).getTime() : 0;
  if (pauseUntil.getTime() > curMs) {
    await sb
      .from("leads")
      .update({ ai_paused_until: pauseUntil.toISOString() })
      .eq("id", leadId);
  }
}

// ── Actividad Hans / SCHULE (para celebrationIfUsed) ──────────────────
// STUB Gelfis 2026-08-14: los endpoints/tablas de actividad de Hans y
// SCHULE aún no existen en el repo. Retornan false hoy → el motor
// siempre servirá la variante base del welcome_week. Cuando integremos
// el tracking de actividad (webhooks Hans/SCHULE → columnas
// students.hans_first_used_at / schule_first_used_at o similar),
// reemplazar el `return false` por la consulta real.
export async function hasUsedHans(_leadId: string): Promise<boolean> {
  // TODO: consultar students.hans_first_used_at cuando exista, o hacer
  // fetch a endpoint interno de Hans que devuelva last_activity_at.
  return false;
}
export async function hasUsedSchule(_leadId: string): Promise<boolean> {
  // TODO: consultar exercise_results o schule_progress cuando exista.
  return false;
}

// ── Check if lead paid after chain started ─────────────────────────────

export async function hasLeadPaid(
  sb: SupabaseClient,
  leadId: string,
  since: string,
): Promise<boolean> {
  // Check via lead status
  const { data: lead } = await sb
    .from("leads")
    .select("status")
    .eq("id", leadId)
    .maybeSingle();
  if (lead && (lead as { status: string }).status === "converted") return true;

  // Check via payments table (matched by lead email → student → payments)
  const { data: leadRow } = await sb
    .from("leads")
    .select("email")
    .eq("id", leadId)
    .maybeSingle();
  const email = (leadRow as { email: string | null } | null)?.email;
  if (!email) return false;

  const { data: student } = await sb
    .from("students")
    .select("id, users!inner(email)")
    .eq("users.email", email)
    .maybeSingle();
  if (!student) return false;

  const { data: payments } = await sb
    .from("payments")
    .select("id")
    .eq("student_id", (student as { id: string }).id)
    .eq("status", "paid")
    .gte("created_at", since)
    .limit(1);
  if (payments && payments.length > 0) return true;

  return false;
}

// ── Advance chain (called by cron) ─────────────────────────────────────

// R4: transactional chains bypass the 3h minimum spacing rule
const R4_EXEMPT_CHAINS = new Set(["chain2_link_sent", "chain5_reschedule"]);

/** Cadenas disparadas por acciones del closer: sin WhatsApp automático
 *  (Gelfis 2026-12-02) — ver guard en advanceChain. */
export const CLOSER_MANUAL_CHAINS = new Set([
  "chain8a_agendar", "chain8b_no_contesto", "chain8c_info", "chain8d_propuesta",
  "chain8e_seguimiento", "chain8g_reactivacion", "sesion_attended", "sesion_absent",
]);
const R4_MIN_GAP_MS = 3 * 3_600_000;

type ChainRow = {
  id: string;
  lead_id: string;
  chain_type: string;
  objection_chip: string | null;
  current_step: number;
  started_at: string;
  next_fire_at: string | null;
  paused_until: string | null;
  last_auto_sent_at: string | null;
  metadata: Record<string, unknown>;
};

export async function advanceChain(chain: ChainRow): Promise<{
  action: "sent" | "skipped_paid" | "completed" | "error" | "cancelled_invalid_wa";
  templateKind?: string;
}> {
  const sb = supabaseAdmin();
  const def = CHAIN_DEFINITIONS[chain.chain_type as ChainType];
  if (!def) return { action: "error" };

  const stepIndex = chain.current_step;
  if (stepIndex >= def.steps.length) {
    // All steps done — shouldn't happen but close it
    await completeChain(sb, chain, def.steps[def.steps.length - 1]);
    return { action: "completed" };
  }

  const step = def.steps[stepIndex];

  // Skip if paid (for chain2 payment triggers)
  if (step.skipIfPaid) {
    const paid = await hasLeadPaid(sb, chain.lead_id, chain.started_at);
    if (paid) {
      await cancelActiveChain(chain.lead_id, "payment_received");
      return { action: "skipped_paid" };
    }
  }

  // Cadenas del closer (Gelfis 2026-12-02): ningún WhatsApp automático —
  // el closer copia y envía sus mensajes a mano. El paso NO envía nada,
  // pero conserva lo demás (tarea del closer, avance/cierre de la cadena).
  if (CLOSER_MANUAL_CHAINS.has(chain.chain_type)) {
    if (step.closerTask) await createCloserTask(sb, chain.lead_id, step.closerTask);
    const next = stepIndex + 1;
    if (next >= def.steps.length) {
      await completeChain(sb, chain, step);
      return { action: "completed" };
    }
    await sb.from("lead_chains").update({
      current_step: next,
      next_fire_at: new Date(new Date(chain.started_at).getTime() + def.steps[next].delayMs).toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", chain.id);
    return { action: "skipped_paid" };
  }

  // Resolve template — orden de precedencia:
  //   1. Celebration variant (si step.celebrationIfUsed y el usuario ya usó)
  //   2. Bonus variant _bonus_vivo/_bonus_vencido (si aplica)
  //   3. Base kind
  const baseTemplateKind = resolveTemplateKind(chain, step);
  let templateKind = baseTemplateKind;
  let tplRow: { body?: string } | null = null;

  // (1) Celebration variant — welcome_week Hans/SCHULE
  if (step.celebrationIfUsed) {
    const used = step.celebrationIfUsed === "hans"
      ? await hasUsedHans(chain.lead_id)
      : await hasUsedSchule(chain.lead_id);
    if (used) {
      const celebrationKind = `${baseTemplateKind}_celebration`;
      const { data } = await sb
        .from("message_templates")
        .select("body")
        .eq("kind", celebrationKind)
        .eq("sub_n", step.templateSubN)
        .eq("channel", "whatsapp")
        .eq("active", true)
        .maybeSingle();
      if (data && (data as { body?: string }).body) {
        templateKind = celebrationKind;
        tplRow = data;
      }
    }
  }

  // (2) Bonus variant — post-trial chains
  if (!tplRow) {
    const bonusAlive = isBonusAlive(chain.started_at, chain.metadata);
    const bonusSuffix = bonusAlive ? "_bonus_vivo" : "_bonus_vencido";
    const bonusKind = `${baseTemplateKind}${bonusSuffix}`;
    const { data: bonusTpl } = await sb
      .from("message_templates")
      .select("body")
      .eq("kind", bonusKind)
      .eq("sub_n", step.templateSubN)
      .eq("channel", "whatsapp")
      .eq("active", true)
      .maybeSingle();
    if (bonusTpl && (bonusTpl as { body?: string }).body) {
      templateKind = bonusKind;
      tplRow = bonusTpl;
    }
  }

  // (3) Fallback: base kind
  if (!tplRow) {
    const { data: baseTpl } = await sb
      .from("message_templates")
      .select("body")
      .eq("kind", baseTemplateKind)
      .eq("sub_n", step.templateSubN)
      .eq("channel", "whatsapp")
      .eq("active", true)
      .maybeSingle();
    tplRow = baseTpl;
  }

  if (!tplRow || !(tplRow as { body?: string }).body) {
    console.error(`[chain-engine] No template found: ${templateKind} sub_n=${step.templateSubN}`);
    return { action: "error", templateKind };
  }

  // Resolve variables
  const vars = await resolveChainVariables(chain.lead_id, chain.metadata, chain.started_at);
  const text = renderTemplate((tplRow as { body: string }).body, vars);

  // Get lead's WhatsApp + ai_paused_until
  const { data: lead } = await sb
    .from("leads")
    .select("whatsapp_normalized, language, ai_paused_until")
    .eq("id", chain.lead_id)
    .maybeSingle();
  const phone = (lead as { whatsapp_normalized: string | null } | null)?.whatsapp_normalized;
  const pausedUntil = (lead as { ai_paused_until: string | null } | null)?.ai_paused_until;

  // Guard Gelfis 2026-08-14: si el lead tiene ai_paused_until activa
  // (típicamente por haber agendado una sesión de plan-alemán), posponer la
  // chain hasta que expire — evita bombardear al lead con múltiples
  // cadenas mientras espera su sesión.
  // Excepción (Gelfis 2026-08-17, bug Ivette): cadenas de rescate
  // transaccional (chain4_absent, chain6_cancel, sesion_absent) tienen
  // def.bypassPause=true — ignoran esta pausa. Sin la excepción, el
  // pauseAllOutbound de una sesión futura silencia el rescate de un
  // no-show anterior del mismo lead (autocanibalismo).
  if (!def.bypassPause && pausedUntil && new Date(pausedUntil).getTime() > Date.now()) {
    await sb.from("lead_chains").update({
      next_fire_at: pausedUntil,
      updated_at: new Date().toISOString(),
    }).eq("id", chain.id);
    return { action: "skipped_paid", templateKind };
  }

  if (phone) {
    // R4: 3h minimum between automatic messages (transactional chains exempt)
    if (!R4_EXEMPT_CHAINS.has(chain.chain_type) && chain.last_auto_sent_at) {
      const elapsed = Date.now() - new Date(chain.last_auto_sent_at).getTime();
      if (elapsed < R4_MIN_GAP_MS) {
        const postponeTo = new Date(new Date(chain.last_auto_sent_at).getTime() + R4_MIN_GAP_MS).toISOString();
        await sb.from("lead_chains").update({
          next_fire_at: postponeTo,
          updated_at: new Date().toISOString(),
        }).eq("id", chain.id);
        return { action: "skipped_paid", templateKind };
      }
    }

    // Send window check: 09:00-21:00 Berlin, no domingos.
    // Excepciones (Gelfis 2026-08-23):
    //   1. Cadenas transaccionales (def.bypassPause) — bug Yamileth:
    //      sesión asistida un domingo → mensaje se postergaba a lunes.
    //   2. Chain con metadata.bypass_gate_on_start=true — arranque
    //      humano (profe/closer/admin marca acción). Regla: "Stiv no
    //      envía automáticos los domingos, PERO si alguien marca una
    //      acción, la chain sale en el momento". El flag se consume
    //      abajo tras enviar (steps subsiguientes respetan el gate).
    const bypassGateOnce = (chain.metadata as { bypass_gate_on_start?: boolean } | null)
      ?.bypass_gate_on_start === true;
    // Fix Gelfis 2026-10-24: las transaccionales solo saltan el horario en
    // el PRIMER paso (rescate inmediato). Los seguimientos (24h, 3d…) no son
    // urgentes: chain4_absent salía a las 02:50 Berlín y gastaba el cap
    // horario de madrugada. Esos pasos respetan 09-21 (domingo sí vale).
    const bypassWindow = bypassGateOnce || (def.bypassPause === true && stepIndex === 0);
    const inWindow = def.bypassPause ? isBerlinDaytime() : isWithinSendWindow();
    if (!bypassWindow && !inWindow) {
      const next9am = getNext9amBerlin();
      await sb.from("lead_chains").update({
        next_fire_at: next9am.toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", chain.id);
      return { action: "skipped_paid", templateKind };
    }

    // Preludio testimonial (Gelfis 2026-08-14, fix base64 2026-08-15):
    // antes del texto del step, envía el mensaje de contexto + audio del
    // estudiante. Descarga el audio server-side (Buffer via R2 GetObject)
    // y lo manda como base64 a Evolution — bypasea el bug de URLs R2
    // firmadas que devolvían 403 en Evolution (mismatch virtual-hosted
    // vs path-style en la firma AWS SDK v3).
    //
    // Fallback gracioso: si no hay testimonials activos, descarga falla,
    // o cualquier send falla → sigue con el texto principal del step
    // sin bloquear la cadena.
    // Fix Gelfis 2026-10-23: cuando el texto principal del step falla por
    // hourly_cap (retriable), el engine reintenta el step completo +1h
    // después → el preludio testimonial se re-enviaba cada reintento. Hasta
    // 28 copias por lead detectadas. Ahora persistimos un flag por step en
    // chain.metadata para que el preludio solo salga 1 vez por step.
    const preludeFlagKey = `prelude_sent_step_${stepIndex}`;
    const currentMetaForPrelude = (chain.metadata ?? {}) as Record<string, unknown>;
    const preludeAlreadySent = currentMetaForPrelude[preludeFlagKey] === true;

    // Gelfis 2026-11-04: los mensajes de "Asistió" (chain1_attended) y los
    // de "Inscripción/link pago" (chain2_link_sent) son los de más valor
    // comercial — van por el número CALENTADO (wa_setter_instance) para
    // que no los coma un ban del número v5. El canal "setter" ya existe
    // en lib/whatsapp.ts y enruta automáticamente. El resto de chains
    // (chain6, welcome steps 1-4, recordatorios) sigue por el número v5
    // (que mientras esté castigado, los lead solo verá por email — cuando
    // levantemos el kill v5 volverán a salir por WA).
    //
    // Gelfis 2026-11-08 (Fase 2a — Hormozi guardrails): añadimos
    // chain3_obj_precio, chain4_absent y chain7_reactivation al routing
    // setter.
    //
    // Gelfis 2026-11-12 (reversión tras ban v6 11.11): tras un ban del
    // v6 por sobre-volumen (35+ msgs/día en día warm 5), revertimos al
    // set original. chain3, chain4 y chain7 vuelven a caer bajo kill
    // switch global (= no se envían auto por WA). El equipo las maneja
    // manualmente mientras v6 se re-calienta de día 1. Objetivo:
    // mantener cap ≤10/día en v6 durante 2 semanas antes de reconsiderar.
    const SETTER_CHAIN_TYPES = new Set([
      "chain1_attended",
      "chain2_link_sent",
    ]);
    const useSetterChannel = SETTER_CHAIN_TYPES.has(chain.chain_type);
    const channelOpt: "setter" | undefined = useSetterChannel ? "setter" : undefined;

    if (step.preludeTestimonial && !preludeAlreadySent) {
      try {
        const t = await pickTestimonial(chain.lead_id);
        if (t) {
          const introVars = { ...vars, nombre_estudiante: t.nombre_estudiante };
          const introTpl = `Hola {nombre}, oye — antes de que le des más vueltas, escúchate esto de {nombre_estudiante}. Le pasó igual que a ti 👂`;
          const introText = renderTemplate(introTpl, introVars);
          // dedupKey para Capa-1 anti-duplicados — identifica unívocamente
          // "este testimonial en este step de esta chain para este lead".
          const introDedupKey = `testimonial_intro:${t.id}:${chain.id}:${stepIndex}`;
          const audioDedupKey = `testimonial_audio:${t.id}:${chain.id}:${stepIndex}`;
          const introRes = await sendWhatsappText(phone, introText, {
            kind: "testimonial_chain2",
            dedupKey: introDedupKey,
            channel: channelOpt,
          });

          if (introRes.ok) {
            const fetched = await fetchTestimonialAudio(t);
            if (fetched.ok) {
              const audioRes = await sendWhatsappAudio(phone, fetched.buffer, {
                kind: "testimonial_chain2",
                dedupKey: audioDedupKey,
                channel: channelOpt,
              });
              if (audioRes.ok) {
                await markTestimonialSent(t.id, chain.lead_id, chain.chain_type, stepIndex);
                // Persistir flag ANTES del envío de texto principal para
                // que un fallo retriable no borre el estado del preludio.
                await sb.from("lead_chains").update({
                  metadata: { ...currentMetaForPrelude, [preludeFlagKey]: true },
                }).eq("id", chain.id);
                await sb.from("lead_timeline").insert({
                  lead_id: chain.lead_id,
                  type: "system_message_sent",
                  author: "system",
                  content: `🎤 Testimonial de ${t.nombre_estudiante} enviado (chain ${chain.chain_type} paso ${stepIndex + 1})`,
                  metadata: {
                    kind: "testimonial_chain2",
                    testimonial_id: t.id,
                    chain_id: chain.id,
                    channel: "whatsapp",
                    wa_dedup_key: audioDedupKey,
                  },
                });
              } else {
                console.warn(`[chain-engine] testimonial audio send failed for lead ${chain.lead_id}: ${audioRes.reason}`);
              }
            } else {
              console.warn(`[chain-engine] testimonial audio fetch failed for lead ${chain.lead_id}: ${fetched.error}`);
            }
          }
        }
      } catch (e) {
        console.error("[chain-engine] preludeTestimonial error:", e instanceof Error ? e.message : e);
      }
    }

    // Gelfis 2026-10-30: Routing por canal. welcome_week steps 1-4 ahora
    // usan channel="chat" (chat interno de la academia). El resto sigue
    // en WhatsApp. Si el step tiene channel="chat" y el lead tiene
    // converted_to_user_id, enviar por mensaje interno; si no (lead no
    // convertido todavía) fallback a WhatsApp para no perder el mensaje.
    const wantsChat = step.channels.includes("chat");
    // Tipo laxo para unificar WhatsappResult y resultado de chat (que no
    // es un discriminated union estricto).
    type SendRes = { ok: true; messageId?: string | null } | { ok: false; reason: string };
    let res: SendRes;
    if (wantsChat) {
      const { data: leadFull } = await sb
        .from("leads")
        .select("converted_to_user_id")
        .eq("id", chain.lead_id)
        .maybeSingle();
      const studentUserId = (leadFull as { converted_to_user_id: string | null } | null)?.converted_to_user_id;
      if (!studentUserId) {
        console.warn(`[chain-engine] step channel=chat pero lead ${chain.lead_id} no está convertido — fallback a WhatsApp`);
        res = await sendWhatsappText(phone, text, { kind: templateKind, bypassNightGate: bypassWindow });
      } else {
        try {
          const { data: adminRow } = await sb
            .from("users")
            .select("id")
            .in("role", ["superadmin", "admin"])
            .eq("active", true)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle();
          const adminId = (adminRow as { id: string } | null)?.id;
          if (!adminId) throw new Error("no_admin_user_found");
          const chatId = await ensureDirectChat(adminId, studentUserId);
          const msg = await sendMessage({ chatId, authorId: adminId, content: text });
          res = msg ? { ok: true, messageId: msg.id } : { ok: false, reason: "empty_chat_message" };
        } catch (e) {
          res = { ok: false, reason: `chat_send_failed:${e instanceof Error ? e.message : "unknown"}` };
        }
      }
    } else {
      // Pasar bypassNightGate cuando la chain es transaccional (bypassPause
      // en def o bypass_gate_on_start en metadata). Bug Myriam 2026-09-30:
      // chain4_absent salta gate del chain-engine pero era bloqueada por
      // night_gate independiente en whatsapp.ts a las 06:00 Berlin.
      res = await sendWhatsappText(phone, text, {
        kind: templateKind,
        bypassNightGate: bypassWindow,
        channel: channelOpt,
      });
    }

    // R4: update last_auto_sent_at after successful send. También
    // consumimos bypass_gate_on_start (si estaba en metadata) — el flag
    // solo aplica al primer envío; steps subsiguientes respetan el gate.
    if (res.ok) {
      const currentMeta = (chain.metadata ?? {}) as Record<string, unknown>;
      const cleanedMeta: Record<string, unknown> = { ...currentMeta };
      const hadBypass = cleanedMeta.bypass_gate_on_start === true;
      if (hadBypass) delete cleanedMeta.bypass_gate_on_start;
      await sb.from("lead_chains").update({
        last_auto_sent_at: new Date().toISOString(),
        ...(hadBypass ? { metadata: cleanedMeta } : {}),
      }).eq("id", chain.id);
    }

    // Gelfis 2026-08-15: persistir el body RENDERIZADO en timeline en vez
    // de un log corto ("💬 Cadena X paso N enviado"). Permite diagnosticar
    // envíos aparentemente vacíos o con placeholders sin resolver, ver
    // exactamente qué recibió el lead. Bug detectado post-conversión Kelly.
    await sb.from("lead_timeline").insert({
      lead_id: chain.lead_id,
      type: res.ok ? "system_message_sent" : "send_failed",
      author: "system",
      content: res.ok
        ? text
        : `💬 Falló cadena ${chain.chain_type} paso ${stepIndex + 1}: ${res.reason}`,
      metadata: {
        kind: templateKind,
        channel: wantsChat ? "chat" : "whatsapp",
        chain_id: chain.id,
        chain_type: chain.chain_type,
        chain_step: stepIndex,
        template_len: text.length,
      },
    });

    // Alerta si el body renderizado tiene longitud sospechosamente corta
    // — señal de placeholders sin resolver o template mal armado.
    if (res.ok && text.trim().length < 20) {
      console.error(
        `[chain-engine] ⚠️ Cuerpo sospechoso corto (${text.length} chars) ` +
        `enviado a lead ${chain.lead_id} en ${chain.chain_type} paso ${stepIndex + 1}. ` +
        `Body: ${JSON.stringify(text)}`,
      );
    }

    // Bug Myriam 2026-09-30: si el fallo fue por gate temporal
    // (night_gate, daily_cap_reached, whatsapp_globally_disabled) NO
    // avanzar step — reintentar más tarde. Antes el motor daba el step
    // por procesado y el mensaje se perdía para siempre.
    const RETRIABLE_REASONS = new Set([
      "night_gate", "daily_cap_reached", "hourly_cap_reached", "whatsapp_globally_disabled",
    ]);
    if (!res.ok && RETRIABLE_REASONS.has(res.reason ?? "")) {
      // Reprogramar next_fire: si night_gate → próximas 08:00 Berlin;
      // si cap/kill → +1h para reintentar cuando ceda.
      const now = new Date();
      let retryAt: Date;
      if (res.reason === "night_gate") {
        // Próximas 08:00 Berlin (una hora antes que 09:00 gate del chain-engine).
        retryAt = getNext9amBerlin();
        retryAt = new Date(retryAt.getTime() - 3600_000);   // 08:00 en vez de 09:00
      } else {
        retryAt = new Date(now.getTime() + 60 * 60_000);    // +1h
      }
      await sb.from("lead_chains").update({
        next_fire_at: retryAt.toISOString(),
        updated_at:   now.toISOString(),
      }).eq("id", chain.id);
      return { action: "skipped_paid", templateKind };
    }

    // Bug Leidy 2026-08-19: si Evolution responde `exists:false` el número
    // no está en WhatsApp — no tiene sentido reintentar en los siguientes
    // steps. Antes la chain seguía avanzando y quemaba 2-3 pasos con
    // fallos idénticos. Cerramos la chain al primer fallo de este tipo.
    if (!res.ok && /\"exists\"\s*:\s*false/.test(res.reason ?? "")) {
      await sb.from("lead_chains").update({
        completed_at: new Date().toISOString(),
        cancel_reason: "invalid_whatsapp_number",
        updated_at: new Date().toISOString(),
      }).eq("id", chain.id);
      await sb.from("lead_timeline").insert({
        lead_id: chain.lead_id,
        type: "status_change",
        author: "system",
        content: `Cadena cerrada: número WhatsApp inexistente (${phone})`,
        metadata: {
          kind: "chain_cancelled",
          chain_id: chain.id,
          chain_type: chain.chain_type,
          reason: "invalid_whatsapp_number",
        },
      });
      return { action: "cancelled_invalid_wa", templateKind };
    }
  }

  // Create closer task if defined for this step
  if (step.closerTask) {
    await createCloserTask(sb, chain.lead_id, step.closerTask);
  }

  // Setear phase en reschedule_state si el step lo define. Esto lo
  // usa Python (reschedule_flow) para reconocer respuestas contextuales
  // — ej: welcome_week step 4 setea AWAITING_WELCOME_CHECKIN para que
  // el handler capture "1"/"2"/"3" solo en ese estado.
  if (step.setStatePhase) {
    await sb.from("leads").update({
      reschedule_state: {
        phase: step.setStatePhase,
        chain_type: chain.chain_type,
        chain_step: stepIndex,
        started_at: new Date().toISOString(),
      },
    }).eq("id", chain.lead_id);
  }

  // Advance to next step or complete
  const nextStepIndex = stepIndex + 1;
  if (nextStepIndex >= def.steps.length) {
    await completeChain(sb, chain, step);
    return { action: "completed", templateKind };
  }

  const nextStep = def.steps[nextStepIndex];
  const nextFireAt = new Date(new Date(chain.started_at).getTime() + nextStep.delayMs).toISOString();

  await sb.from("lead_chains").update({
    current_step: nextStepIndex,
    next_fire_at: nextFireAt,
    updated_at: new Date().toISOString(),
  }).eq("id", chain.id);

  return { action: "sent", templateKind };
}

// ── Helpers ────────────────────────────────────────────────────────────

function resolveTemplateKind(chain: ChainRow, step: ChainStep): string {
  // For chain4, step 1 has deposit/no-deposit variants
  if (chain.chain_type === "chain4_absent" && step.templateSubN === 1) {
    const hasDeposit = chain.metadata.reserva_prioritaria === true;
    return hasDeposit ? "chain4_absent_deposit" : "chain4_absent_nodeposit";
  }
  return step.templateKind;
}

async function completeChain(
  sb: SupabaseClient,
  chain: ChainRow,
  lastStep: ChainStep,
): Promise<void> {
  await sb.from("lead_chains").update({
    completed_at: new Date().toISOString(),
    cancel_reason: null,
    next_fire_at: null,
    updated_at: new Date().toISOString(),
  }).eq("id", chain.id);

  if (lastStep.onComplete?.setStatus) {
    // Gelfis 2026-08-01: si la cadena cierra en `en_reactivacion`, agendar
    // el siguiente contacto en +30d para que el motor de reactivación
    // (chain8g_reactivacion) lo tome. Antes lo dejábamos en null y el
    // lead quedaba huérfano.
    const nextContactDate = lastStep.onComplete.setStatus === "en_reactivacion"
      ? new Date(Date.now() + 30 * 24 * 3_600_000).toISOString()
      : null;
    await sb.from("leads").update({
      status: lastStep.onComplete.setStatus,
      next_contact_date: nextContactDate,
    }).eq("id", chain.lead_id);

    await sb.from("lead_timeline").insert({
      lead_id: chain.lead_id,
      type: "status_change",
      author: "system",
      content: `Cadena ${chain.chain_type} completada → status: ${lastStep.onComplete.setStatus}`,
      metadata: { kind: "chain_completed", chain_type: chain.chain_type },
    });
  }
}

function isWithinSendWindow(): boolean {
  const berlinNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Berlin" }));
  const hour = berlinNow.getHours();
  const day = berlinNow.getDay();
  if (day === 0) return false; // No Sundays
  return hour >= 9 && hour < 21;
}

function isBerlinDaytime(): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", hour: "2-digit", hour12: false,
  }).format(new Date()));
  return hour >= 9 && hour < 21;
}

function getNext9amBerlin(): Date {
  // El motor posterga fuera de ventana (09-21 Berlin) al próximo 09:00 Berlin.
  // Bug histórico (Hernantorres 2026-08-19): la versión anterior SIEMPRE
  // sumaba 1 día — si el motor corría a las 08:38 Berlin, en vez de
  // posponer 22 min (hoy 09:00) posponía 24h22min (mañana 09:00). Además
  // calculaba el offset TZ desde `toLocaleString("en-US")`, que Vercel
  // interpretaba en UTC y devolvía offsets erróneos por DST (2h de deriva
  // en verano CEST). Fix: calcular en Berlin con Intl.DateTimeFormat y
  // construir el instante UTC de forma iterativa (converge en 1-2 pasos).
  const now = new Date();
  const berlinFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const parts = Object.fromEntries(
    berlinFmt.formatToParts(now).map(p => [p.type, p.value]),
  );
  const berlinH = Number(parts.hour);

  // Día objetivo en Berlin: hoy si aún no pasaron las 09:00, mañana si ya.
  const [y, m, d] = [Number(parts.year), Number(parts.month), Number(parts.day)];
  let target = new Date(Date.UTC(y, m - 1, d));
  if (berlinH >= 9) target = new Date(target.getTime() + 86_400_000);

  // Construir el instante UTC que corresponde a "target 09:00 Berlin".
  // Iterativo: asumir UTC → medir hora Berlin → corregir. Converge en 1-2
  // iteraciones incluso en cambios DST.
  let guess = new Date(Date.UTC(
    target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate(), 9, 0, 0,
  ));
  for (let i = 0; i < 3; i++) {
    const gParts = Object.fromEntries(
      berlinFmt.formatToParts(guess).map(p => [p.type, p.value]),
    );
    const gH = Number(gParts.hour), gMin = Number(gParts.minute);
    const gDay = Number(gParts.day);
    const dayDiff = target.getUTCDate() - gDay;
    const diffMs = ((9 - gH + dayDiff * 24) * 60 - gMin) * 60_000;
    if (diffMs === 0) break;
    guess = new Date(guess.getTime() + diffMs);
  }

  // Domingo Berlin → saltar a lunes 09:00.
  const dayName = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Berlin", weekday: "short",
  }).format(guess);
  if (dayName === "Sun") guess = new Date(guess.getTime() + 86_400_000);

  return guess;
}

// ── Closer task creation ──────────────────────────────────────────────

async function createCloserTask(
  sb: SupabaseClient,
  leadId: string,
  taskDef: CloserTaskDef,
): Promise<void> {
  const { data: lead } = await sb
    .from("leads")
    .select("closer_id")
    .eq("id", leadId)
    .maybeSingle();
  const closerId = (lead as { closer_id: string | null } | null)?.closer_id;
  if (!closerId) return;

  const fechaProgramada = new Date(Date.now() + taskDef.delayHours * 3_600_000).toISOString();
  const fechaVence = new Date(Date.now() + (taskDef.delayHours + taskDef.venceEnHours) * 3_600_000).toISOString();

  await sb.from("tareas_closer").insert({
    closer_id: closerId,
    lead_id: leadId,
    paso: 1,
    tipo: taskDef.tipo,
    canal: "llamada",
    plantilla: taskDef.description,
    fecha_programada: fechaProgramada,
    prioridad: taskDef.prioridad,
    fecha_vence: fechaVence,
  });
}

// ── Get pending chains for cron ────────────────────────────────────────

/**
 * Prioridad de procesamiento (menor = primero). Gelfis 2026-09-29:
 * cuando hay backlog tras caída de WhatsApp, priorizar leads que YA
 * se comprometieron (asistieron a trial o sesión) sobre las cadenas
 * de rescate y drip.
 *
 * 0 = leads activos que esperan respuesta post-compromiso
 * 1 = rescate transaccional post-no-show
 * 2 = cadenas conversacionales y objeciones (drip)
 * 3 = pings marketing (dormant, testimonios)
 */
const CHAIN_PRIORITY: Record<string, number> = {
  chain1_attended:      0,
  chain2_link_sent:     0,
  sesion_attended:      0,
  welcome_week:         0,
  chain4_absent:        1,
  chain6_cancel:        1,
  sesion_absent:        1,
};

export async function getPendingChains(): Promise<ChainRow[]> {
  const sb = supabaseAdmin();
  const now = new Date().toISOString();

  // Cap por tick — configurable en system_config.wa_burst_cap_per_tick.
  // Durante warm-up bajamos este cap para reducir ráfagas.
  const { data: capRow } = await sb.from("system_config")
    .select("value").eq("key", "wa_burst_cap_per_tick").maybeSingle();
  const burstCap = parseInt((capRow as { value?: string } | null)?.value ?? "20", 10) || 20;

  const { data, error } = await sb
    .from("lead_chains")
    .select("id, lead_id, chain_type, objection_chip, current_step, started_at, next_fire_at, paused_until, last_auto_sent_at, metadata")
    .is("completed_at", null)
    .lte("next_fire_at", now)
    .or(`paused_until.is.null,paused_until.lte.${now}`)
    .limit(200);   // fetch amplio para permitir ordenamiento por prioridad

  if (error) {
    console.error("[chain-engine] getPendingChains error:", error.message);
    return [];
  }

  const rows = (data ?? []) as ChainRow[];
  rows.sort((a, b) => {
    const pa = CHAIN_PRIORITY[a.chain_type] ?? 2;
    const pb = CHAIN_PRIORITY[b.chain_type] ?? 2;
    if (pa !== pb) return pa - pb;
    // Secundario: más antiguo (next_fire vencido) primero.
    return (a.next_fire_at ?? "").localeCompare(b.next_fire_at ?? "");
  });

  return rows.slice(0, burstCap);
}
