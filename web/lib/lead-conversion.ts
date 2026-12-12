import { z } from "zod";
import { supabaseAdmin } from "./supabase";
import {
  createStudent,
  subscriptionDetails,
  subscriptionTypeLabel,
  type CefrLevel,
  type SubscriptionType,
} from "./students";
import { sendWelcomeStudentEmail } from "./email/send";
import { issueGarantiaCertificate, type GarantiaSource } from "./garantia-cert";
import { isGroupPlanStudent } from "./club-only";
import { sendWhatsappText } from "./whatsapp";
import { getLeadTrialTeacher } from "./trial-compensation";
import { startChain, cancelActiveChain } from "./chain-engine";
import { cancelPendingFollowups } from "./post-trial-followups";
import { resolveChainVariables } from "./chain-variables";
import { renderTemplate } from "./message-stats";
import { normalizeStudentLevel, resolveStudentPlan } from "./student-plan";
import { runPostConversionFlow } from "./post-conversion-flow";
import { applyReferralReward } from "./referrals";

export const ConvertBody = z.object({
  email:             z.string().trim().toLowerCase().email(),
  fullName:          z.string().trim().min(2).max(120),
  phone:             z.string().trim().min(5).max(30).nullable(),
  // Gelfis 2026-07-20: TODO en español. Aceptamos el campo por
  // compat con paneles admin viejos, pero lo pisamos a "es".
  language:          z.enum(["es", "de"]).default("es").transform(() => "es" as const),
  // Acepta lo que venga del lead ("A0", "A1.1", "B2+", "unsure"…) y lo
  // normaliza a nivel de curso A1–C1. Los alumnos empiezan en A1.
  currentLevel:      z.string().trim().max(20).nullable().default(null).transform(normalizeStudentLevel),
  goal:              z.string().trim().max(300).nullable().default(null),
  // Meta del catálogo (a1_a2 | b1 | b2 | c1 | fluidez_total) y pack
  // elegido (ritmo, meta única o kids). Con ellos se resuelve el
  // contrato real en resolveStudentPlan; classesRemaining queda como
  // pista legada.
  goalId:            z.string().trim().max(40).nullable().default(null),
  packId:            z.string().trim().max(40).nullable().default(null),
  clasesTotales:     z.coerce.number().int().min(0).max(500).nullable().default(null),
  subscriptionType:  z.enum(["single_classes", "package", "monthly_subscription", "combined"]),
  classesRemaining:  z.coerce.number().int().min(0).max(500).default(0),
  classesPerMonth:   z.coerce.number().int().min(0).max(100).nullable().default(null),
  monthlyPriceEuros: z.coerce.number().min(0).max(10000).nullable().default(null),
  currency:          z.enum(["EUR", "USD", "CHF"]).default("EUR"),
  // Horarios preferidos del estudiante (texto libre, e.g. "Lunes y
  // miércoles 18:00 CET"). El modal del profesor lo recoge — se
  // persiste en students.notes para que el equipo pueda agendar
  // (Gelfis 2026-06-23).
  horarios:          z.string().trim().max(300).nullable().default(null),
});

export type ConvertInput = z.infer<typeof ConvertBody>;

export type ConvertResult = {
  ok: true;
  alreadyConverted?: boolean;
  studentId: string | null;
  userId: string;
  emailSent: boolean;
  tempPassword: string | null;
};

export type ConvertOptions = {
  skipLegacyCommission?: boolean;
  stripeCustomerId?: string;
  ofertaId?: string;
  conversionSource?: string;
  /** auto-conversion (Stripe) corre su propio post-conversion flow con comisiones; el resto no. */
  skipPostConversionFlow?: boolean;
};

export async function convertLeadToStudent(
  leadId: string,
  body: ConvertInput,
  options?: ConvertOptions,
): Promise<ConvertResult> {
  const sb = supabaseAdmin();

  const { data: lead, error: leadErr } = await sb
    .from("leads")
    .select("id, status, whatsapp_normalized, converted_to_user_id, closer_id, trial_attended_at")
    .eq("id", leadId)
    .maybeSingle();

  if (leadErr || !lead) throw new Error("lead_not_found");

  if (lead.converted_to_user_id) {
    const { data: existing } = await sb
      .from("students")
      .select("id")
      .eq("user_id", lead.converted_to_user_id)
      .maybeSingle();
    return {
      ok: true,
      alreadyConverted: true,
      studentId: existing?.id ?? null,
      userId: lead.converted_to_user_id,
      emailSent: false,
      tempPassword: null,
    };
  }

  const plan = resolveStudentPlan({
    packId:            body.packId,
    goalId:            body.goalId,
    goal:              body.goal,
    subscriptionType:  body.subscriptionType,
    classesPerMonth:   body.classesPerMonth,
    monthlyPriceEuros: body.monthlyPriceEuros,
    clasesTotales:     body.clasesTotales,
    classesRemaining:  body.classesRemaining,
  });
  const monthlyPriceCents = plan.monthlyPriceCents;
  const subscriptionType: SubscriptionType =
    plan.subscriptionType === "monthly_subscription" || body.subscriptionType === "monthly_subscription"
      ? "monthly_subscription"
      : (body.subscriptionType as SubscriptionType);

  const created = await createStudent({
    email:             body.email,
    fullName:          body.fullName,
    phone:             body.phone ?? lead.whatsapp_normalized,
    language:          body.language,
    leadId:            lead.id,
    currentLevel:      body.currentLevel as CefrLevel,
    // Meta del catálogo si se pudo resolver; si no, el texto libre del lead.
    goal:              plan.goal ?? body.goal,
    subscriptionType,
    clasesTotales:     plan.clasesTotales,
    clasesDesbloqueadas: plan.clasesDesbloqueadas,
    classesPerMonth:   plan.classesPerMonth,
    monthlyPriceCents,
    currency:          body.currency,
  });

  if (options?.stripeCustomerId || options?.ofertaId || options?.conversionSource) {
    const extraFields: Record<string, unknown> = {};
    if (options.stripeCustomerId) extraFields.stripe_customer_id = options.stripeCustomerId;
    if (options.ofertaId) extraFields.oferta_id = options.ofertaId;
    if (options.conversionSource) extraFields.conversion_source = options.conversionSource;
    await sb.from("students").update(extraFields).eq("id", created.studentId);
  }

  // ═══ Bono clase de conversación (Gelfis 2026-09-30) ═══
  // Si convierte dentro de las 48h posteriores a asistir a su trial,
  // gana una clase de conversación gratis. Aquí solo se REGISTRA el
  // derecho (students.bono_conversacion_at) — la clase se agenda a mano
  // desde el panel (sección "Bonos de conversación pendientes" en /admin).
  // La promesa la lleva chain1_attended variante _bonus_vivo.
  try {
    const attendedAt = (lead as { trial_attended_at?: string | null }).trial_attended_at;
    if (attendedAt && Date.now() - new Date(attendedAt).getTime() <= 48 * 3_600_000) {
      await sb.from("students")
        .update({
          bono_conversacion_at: new Date().toISOString(),
          // Bono de Acción Rápida (Gelfis 2026-11-26): el bono incluye
          // "todas tus clases grabadas" — se activa el toggle aquí.
          recordings_enabled: true,
        })
        .eq("id", created.studentId);
      const horas = Math.round((Date.now() - new Date(attendedAt).getTime()) / 3_600_000);
      await sb.from("lead_timeline").insert({
        lead_id: lead.id,
        type:    "status_change",
        author:  "system",
        content: `🎁 Bono GANADO: clase de conversación gratis (convirtió ${horas}h después del trial, dentro de la ventana de 48h). Pendiente de agendar.`,
      });
    }
  } catch (e) {
    console.error("[convert] bono conversacion check failed (non-fatal):", e instanceof Error ? e.message : e);
  }

  const trial = await getLeadTrialTeacher(lead.id);
  if (trial) {
    const updateFields: Record<string, unknown> = {
      trial_teacher_id: trial.teacherId,
      trial_class_id:   trial.classId,
    };

    const { data: script } = await sb
      .from("trial_class_scripts")
      .select("teacher_notes")
      .eq("class_id", trial.classId)
      .maybeSingle();

    // Combina horarios (del modal del profesor) + teacher_notes (script
    // de la clase) en students.notes. Fix Gelfis 2026-06-23: el campo
    // "Horarios" del modal antes se descartaba.
    const noteParts: string[] = [];
    if (body.horarios) noteParts.push(`Horarios preferidos: ${body.horarios}`);
    if (script?.teacher_notes) noteParts.push(script.teacher_notes);
    if (noteParts.length > 0) {
      updateFields.notes = noteParts.join("\n\n");
    }

    await sb.from("students")
      .update(updateFields)
      .eq("id", created.studentId);
  } else if (body.horarios) {
    // No hubo trial pero el profe rellenó horarios → persistir igual.
    await sb.from("students")
      .update({ notes: `Horarios preferidos: ${body.horarios}` })
      .eq("id", created.studentId);
  }

  // Asignación de profesor + grupo 1:1 + documento de apuntes + aviso al
  // profe. Hasta 2026-09-24 solo corría en las conversiones por Stripe:
  // las manuales ("pago confirmado", admin, venta aprobada) dejaban al
  // alumno sin profe, sin grupo y sin documento (caso Yenny).
  // Recompensa de referido también en conversiones manuales (idempotente:
  // solo actúa si el lead vino con código y aún no se premió).
  try { await applyReferralReward(lead.id); }
  catch (e) { console.warn("[lead-conversion] applyReferralReward failed:", e instanceof Error ? e.message : e); }

  if (!options?.skipPostConversionFlow) {
    const trialAttended = !!trial;
    await runPostConversionFlow({
      leadId:         lead.id,
      studentId:      created.studentId,
      leadName:       body.fullName,
      closerId:       (lead as { closer_id?: string | null }).closer_id ?? null,
      trialTeacherId: trial?.teacherId ?? null,
      trialAttended,
      packLabel:      `${plan.ritmo ?? subscriptionType} · ${plan.clasesTotales} clases`,
    }).catch(e => console.error("[convert] post-conversion flow failed (non-fatal):", e instanceof Error ? e.message : e));
  }

  // Legacy commission system (trial-compensation.ts) DESACTIVADO.
  // Todas las comisiones pasan por commission-engine.ts (bono_cierre + % por rango).
  // El caller (auto-conversion.ts) llama registerBonoCierre + registerCommission directamente.

  await sb.from("leads")
    .update({ status: "converted", next_contact_date: null, converted_at: new Date().toISOString() })
    .eq("id", lead.id);

  await sb.from("lead_timeline").insert({
    lead_id: lead.id,
    type:    "conversion",
    author:  "gelfis",
    content: `Converted to student (${subscriptionType}${plan.ritmo ? ` · ${plan.ritmo}` : ""} · meta ${plan.goal ?? body.goal ?? "?"} · ${plan.clasesTotales} clases). Email: ${body.email}`,
    metadata: {
      user_id:           created.userId,
      student_id:        created.studentId,
      subscription_type: subscriptionType,
      goal:              plan.goal,
      ritmo:             plan.ritmo,
      clases_totales:    plan.clasesTotales,
    },
  });

  const platformUrl = process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de";
  const hansUrl     = process.env.HANS_URL     ?? "https://hans.aprender-aleman.de";
  const schuleUrl   = process.env.SCHULE_URL   ?? "https://schule.aprender-aleman.de";

  // ═══ Garantía de Nivel por Escrito (Gelfis 2026-08-06) ═══
  // PDF personalizado emitido en cada conversión del Método Nativo y
  // adjuntado al email de bienvenida. También queda como certificado
  // en el perfil (panel del estudiante + ficha admin). Best-effort:
  // si falla, la conversión sigue y el cert puede emitirse después
  // desde el backfill admin.
  let garantiaAttachment: { filename: string; content: Buffer; contentType?: string } | undefined;
  try {
    let source: GarantiaSource;
    if (options?.ofertaId) {
      const { data: ofertaRow } = await sb
        .from("ofertas_enviadas")
        .select("meta, ritmo, tipo_pago, clases_totales")
        .eq("id", options.ofertaId)
        .maybeSingle();
      const ofr = ofertaRow as { meta: string; ritmo: string | null; tipo_pago: string; clases_totales: number } | null;
      source = {
        meta:            ofr?.meta ?? plan.goal ?? body.goal,
        ritmo:           ofr?.ritmo ?? plan.ritmo,
        tipoPago:        ofr?.tipo_pago ?? null,
        clasesTotales:   ofr?.clases_totales ?? plan.clasesTotales,
        fechaConversion: new Date(),
      };
    } else {
      // Conversión manual (transferencia / closer / profe): mismo plan
      // resuelto que se guardó en el estudiante.
      source = {
        meta:            plan.goal ?? body.goal,
        ritmo:           plan.ritmo,
        tipoPago:        subscriptionType === "monthly_subscription" ? "suscripcion" : "unico",
        clasesTotales:   plan.clasesTotales,
        fechaConversion: new Date(),
      };
    }

    if (created.studentId) {
      const issued = await issueGarantiaCertificate({
        studentId:      created.studentId,
        nombreCompleto: body.fullName,
        source,
      });
      if (issued) {
        garantiaAttachment = {
          filename:    `Garantia-de-Nivel-${issued.numero}.pdf`,
          content:     issued.pdfBuffer,
          contentType: "application/pdf",
        };
      }
    }
  } catch (e) {
    console.error("[convert] garantia issuance failed (non-fatal):", e instanceof Error ? e.message : e);
  }

  const emailResult = await sendWelcomeStudentEmail(body.email, {
    name:                body.fullName.split(/\s+/)[0] || body.fullName,
    email:               body.email,
    tempPassword:        created.tempPassword,
    platformUrl,
    hansUrl,
    schuleUrl,
    subscriptionLabel:   subscriptionTypeLabel(subscriptionType, body.language),
    subscriptionDetails: subscriptionDetails(
      {
        subscriptionType,
        classesRemaining:  plan.clasesTotales,
        classesPerMonth:   plan.classesPerMonth,
        monthlyPriceCents: monthlyPriceCents,
        currency:          body.currency,
      },
      body.language,
    ),
    language: body.language,
    // Dúo/Trío no tienen garantía: sin certificado no se promete el adjunto.
    sinGarantia: created.studentId ? await isGroupPlanStudent(created.studentId, plan.ritmo).catch(() => false) : false,
  }, garantiaAttachment ? [garantiaAttachment] : undefined);

  // Guard anti-duplicados del email de garantía (caso Javier
  // 2026-08-06): marcar que este estudiante ya recibió su PDF para
  // que el backfill nunca se lo reenvíe.
  if (emailResult.ok && garantiaAttachment && created.studentId) {
    await sb.from("students")
      .update({ garantia_email_sent_at: new Date().toISOString() })
      .eq("id", created.studentId);
  }

  if (!emailResult.ok) {
    await sb.from("lead_timeline").insert({
      lead_id: lead.id,
      type:    "agent_note",
      author:  "system",
      content: `Welcome email send FAILED: ${emailResult.error}. Temp password: ${created.tempPassword}`,
    });
  }

  await migrateLeadNotesToStudent(sb, lead.id, created.studentId).catch((e) => {
    console.error("[convert] migrateLeadNotesToStudent failed:", e instanceof Error ? e.message : e);
  });

  // ── Cadena welcome_week — activación primera semana (Gelfis 2026-08-14)
  // Reemplaza al WA welcome_student hardcoded. El T+0 se envía síncrono
  // aquí abajo (transaccional — el lead acaba de pagar) usando el
  // template de BD; el motor arranca con skipFirstStep:true y continúa
  // con los steps 2-5 (Hans T+1d, SCHULE T+3d, check-in T+7d).
  //
  // Idempotencia: cancelamos cualquier chain activa previa antes de
  // arrancar (típicamente la lead_chain post-trial: chain1_attended,
  // chain3_obj_*, chain2_link_sent) — el lead pagó, esas ya no aplican.
  const waPhone = body.phone ?? lead.whatsapp_normalized;
  if (waPhone) {
    try {
      await cancelActiveChain(lead.id, "converted_started_welcome_week");
      await cancelPendingFollowups(lead.id, "converted_welcome_week").catch(() => {});
      const nowIso = new Date().toISOString();
      const vars = await resolveChainVariables(lead.id, {}, nowIso);
      const { data: tpl } = await sb
        .from("message_templates")
        .select("body")
        .eq("kind", "welcome_week")
        .eq("sub_n", 1)
        .eq("channel", "whatsapp")
        .eq("active", true)
        .maybeSingle();
      const bodyTpl = (tpl as { body?: string } | null)?.body;
      if (bodyTpl) {
        const waText = renderTemplate(bodyTpl, vars);
        // Gelfis 2026-11-04 (Fase 1 migración v6): el mensaje de bienvenida
        // sincrónico al convertir sale por el número setter calentado (v6),
        // no por el v5 castigado. Los siguientes pasos de welcome_week ya
        // iban por chat interno (channels=["chat"] en chain-definitions).
        const waResult = await sendWhatsappText(waPhone, waText, {
          kind: "welcome_week_t0",
          channel: "setter",
          leadId: lead.id,
        });
        if (!waResult.ok) {
          await sb.from("lead_timeline").insert({
            lead_id: lead.id, type: "agent_note", author: "system",
            content: `welcome_week T+0 WA skipped: ${waResult.reason}`,
          });
          // Si falló por cap, stash en panel pending-manual (Gelfis 2026-11-25).
          const { stashWaManualPendingIfCap } = await import("./wa-permanent-fail");
          await stashWaManualPendingIfCap(sb, {
            leadId: lead.id, phone: waPhone,
            originalKind: "welcome_week_t0", text: waText, reason: waResult.reason,
          }).catch(() => {});
        } else {
          await sb.from("lead_timeline").insert({
            lead_id: lead.id, type: "system_message_sent", author: "system",
            content: waText,
            metadata: { kind: "welcome_week_t0", channel: "whatsapp", chain_type: "welcome_week", chain_step: 0 },
          });
        }
      }
      // Arranca el motor con skipFirstStep=true (el step 0 ya se envió
      // síncrono arriba). El UPDATE posterior avanza a step 1 con
      // next_fire=+24h para que el motor tome el testigo mañana.
      //
      // Bug Saidys 2026-08-27: antes usábamos skipFirstStep=false,
      // asumiendo que el UPDATE a current_step=1 evitaría el duplicado.
      // No funcionaba porque startChain con delayMs=0 llama a
      // advanceChain INLINE dentro de sí mismo (ver chain-engine
      // línea 72-88) — el step 0 se envía ANTES de que llegue el
      // UPDATE. Resultado: doble welcome_week idéntico en 15 segundos.
      await startChain(lead.id, "welcome_week", {}, { skipFirstStep: true });
      await sb.from("lead_chains")
        .update({
          current_step: 1,
          next_fire_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
          last_auto_sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("lead_id", lead.id)
        .is("completed_at", null);
    } catch (e) {
      console.error("[convert] welcome_week startChain error:", e instanceof Error ? e.message : e);
      await sb.from("lead_timeline").insert({
        lead_id: lead.id, type: "agent_note", author: "system",
        content: `welcome_week arranque falló: ${e instanceof Error ? e.message : "unknown"}`,
      });
    }
  }

  return {
    ok:           true,
    studentId:    created.studentId,
    userId:       created.userId,
    emailSent:    emailResult.ok,
    tempPassword: emailResult.ok ? null : created.tempPassword,
  };
}

type SB = ReturnType<typeof supabaseAdmin>;

async function migrateLeadNotesToStudent(
  sb: SB,
  leadId: string,
  studentId: string,
): Promise<void> {
  const { data: gelfisNotes } = await sb
    .from("gelfis_notes")
    .select("note, created_at")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: true });

  const { data: timelineNotes } = await sb
    .from("lead_timeline")
    .select("content, timestamp, author, metadata")
    .eq("lead_id", leadId)
    .in("type", ["teacher_note", "gelfis_note"])
    .order("timestamp", { ascending: true });

  const { data: adminUser } = await sb
    .from("users")
    .select("id")
    .in("role", ["superadmin", "admin"])
    .limit(1)
    .maybeSingle();

  let teacherUserId: string | null = null;
  const { data: trialClass } = await sb
    .from("trial_classes")
    .select("teacher_id")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (trialClass?.teacher_id) {
    const { data: teacher } = await sb
      .from("teachers")
      .select("user_id")
      .eq("id", trialClass.teacher_id as string)
      .maybeSingle();
    teacherUserId = (teacher as { user_id: string } | null)?.user_id ?? null;
  }

  const rows: Array<{
    target_type: string;
    target_id: string;
    author_id: string | null;
    content: string;
    created_at: string;
  }> = [];

  const seen = new Set<string>();

  for (const gn of (gelfisNotes ?? []) as Array<{ note: string; created_at: string }>) {
    const key = `gelfis:${gn.created_at}:${gn.note}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      target_type: "student",
      target_id: studentId,
      author_id: adminUser?.id ?? null,
      content: gn.note,
      created_at: gn.created_at,
    });
  }

  for (const tn of (timelineNotes ?? []) as Array<{ content: string; timestamp: string; author: string; metadata: Record<string, unknown> | null }>) {
    const isTeacher = tn.author === "teacher";
    const authorId = isTeacher ? teacherUserId : (adminUser?.id ?? null);
    const key = `${tn.author}:${tn.timestamp}:${tn.content}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      target_type: "student",
      target_id: studentId,
      author_id: authorId,
      content: tn.content,
      created_at: tn.timestamp,
    });
  }

  if (rows.length > 0) {
    await sb.from("admin_notes").insert(rows);
  }

  const teacherIdForNotes = trialClass?.teacher_id as string | undefined;
  if (teacherIdForNotes && rows.length > 0) {
    const teacherNoteRows = rows.map(r => ({
      teacher_id: teacherIdForNotes,
      student_id: studentId,
      class_id:   null,
      note_type:  "general" as const,
      content:    r.content,
      created_at: r.created_at,
    }));
    await sb.from("teacher_student_notes").insert(teacherNoteRows);
  }
}
