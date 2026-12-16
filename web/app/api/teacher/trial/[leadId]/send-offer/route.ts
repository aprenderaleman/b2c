import { NextResponse } from "next/server";
import { requireTeacherSession, assertTeacherOwnsTrialLead } from "@/lib/teacher-trial-auth";
import { markTrialAttendedAwaitingConversion, type AttendedOptions } from "@/lib/admin-actions";
import { supabaseAdmin } from "@/lib/supabase";
import { buildPagoUrl } from "@/lib/enrollment-checkout";
import { registerContact, actorFromPanelUser } from "@/lib/contacts";
import {
  RITMOS, ONE_TIME_PACKS, KIDS_PACK, GOAL_CLASSES, arranqueNivel, goalLabelFor, oneTimeNameFor, fluidezDisponible, fluidezRuta,
  type RitmoId, type GoalId, type PlanCategory, type PaymentType,
} from "@/lib/trial-packs";
import { isCatalogActive, getActiveCatalog, getCatalogRitmos, getCatalogOneTimePacks, getCatalogKidsPack } from "@/lib/catalog";
import {
  GROUP_FORMAT_LABELS, GROUP_LEVELS, GROUP_PRICES, GROUP_SESSIONS,
  buildGroupUrl, renderGroupOfferMessage,
  type GroupFormat, type GroupLevelId, type GroupRitmo,
} from "@/lib/group-packs";
import { schedulePostTrialFollowup, cancelPendingFollowups } from "@/lib/post-trial-followups";
import { OFFER_DEBOUNCE_MS } from "@/lib/admin-actions";
import { logCloserAction } from "@/lib/closer-actions";
import { PLAN_CLUB } from "@/lib/plan-club";
import { clubClassesForPlan } from "@/lib/club-rules";

/** Línea del Club para el detalle del plan (closer): total fijo por plan. */
const clubLine = (privadas: number) => {
  const club = clubClassesForPlan(privadas);
  return club > 0
    ? `🗣️ Club de conversación los sábados: ${club} clases más (${privadas + club} en total)`
    : `🗣️ Club de conversación los sábados, incluido`;
};

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");

const MONTH_NAMES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

function computeFechaLlegada(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return `${MONTH_NAMES[d.getMonth()]} de ${d.getFullYear()}`;
}

const ONE_TIME_CLASSES = GOAL_CLASSES;

const ESTANDAR_CLASSES_PER_MONTH = 8;

const GOAL_SHORT_LABELS: Record<Exclude<GoalId, "a1_a2">, string> = {
  b1: "B1",
  b2: "B2",
  c1: "C1",
  fluidez_total: "Fluidez Total",
};

/** Nombre comercial de cada meta (mensaje del closer, Gelfis 2026-12-09). */
const GOAL_PLAN_NAMES: Record<GoalId, string> = {
  a1_a2: "Arranque Alemania",
  b1: "Tu B1 Garantizado",
  b2: "Nivel Avanzado",
  c1: "Nivel Profesional",
  fluidez_total: "Fluidez Total",
};
const GOAL_NIVEL_TXT: Record<Exclude<GoalId, "a1_a2" | "fluidez_total">, string> = {
  b1: "meta: nivel B1",
  b2: "meta: nivel B2",
  c1: "meta: nivel C1",
};
/** El plan de 32 clases llega a A1 o a A2 según el nivel del lead. */
const shortLabel = (g: GoalId, nivel: string | null) => g === "a1_a2" ? arranqueNivel(nivel) : GOAL_SHORT_LABELS[g];
const nivelTxt = (g: GoalId, nivel: string | null) => {
  if (g === "a1_a2") return `meta: nivel ${arranqueNivel(nivel)}`;
  if (g !== "fluidez_total") return GOAL_NIVEL_TXT[g];
  const r = fluidezRuta(nivel);
  return `3 niveles: ${r.cursos[0]}, ${r.cursos[1]} y ${r.cursos[2]}`;
};
/** Nivel con el que termina: "Llegas a tu B1 en…". */
const nivelFinal = (g: GoalId, nivel: string | null) => g === "fluidez_total" ? fluidezRuta(nivel).to : shortLabel(g, nivel);
const eur = (cents: number) => `${(cents / 100).toLocaleString("es-ES")} €`;

export async function POST(req: Request, { params }: { params: Promise<{ leadId: string }> }) {
  let user;
  try { user = await requireTeacherSession({ allowCloser: true }); }
  catch { return NextResponse.json({ error: "unauthorized" }, { status: 401 }); }

  const { leadId } = await params;

  try { await assertTeacherOwnsTrialLead(user.id, leadId, user.role); }
  catch { return NextResponse.json({ error: "forbidden" }, { status: 403 }); }

  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; }
  catch { return NextResponse.json({ error: "invalid_body" }, { status: 400 }); }

  const category    = body.category as PlanCategory | undefined;
  const ritmoId     = body.ritmoId as RitmoId | undefined;
  const goalId      = body.goalId as GoalId | undefined;
  const kidsPayment = body.kidsPayment as "single" | "flexible" | undefined;

  if (!category) return NextResponse.json({ error: "missing_category" }, { status: 400 });

  // ── Plan Club (Gelfis 2026-12-12) ───────────────────────────────────
  // Opción secundaria: Club + SCHULE + HANS por 95 €/mes, sin clases
  // privadas ni garantía. El enlace es el Payment Link de SCHULE (plan
  // Habla); SCHULE cobra y da de alta al estudiante. No se guarda en
  // ofertas_enviadas: no hay clases que contratar y así un pago posterior
  // de otro plan nunca se empareja con esta oferta.
  if ((category as string) === "club") {
    const sbC = supabaseAdmin();
    const cCloserId: string | null = user.role === "closer" ? user.id : null;
    const { data: lRow } = await sbC
      .from("leads").select("name, whatsapp_normalized, email, meta, trial_attended_at").eq("id", leadId).maybeSingle();
    if (!lRow) return NextResponse.json({ error: "lead_not_found" }, { status: 404 });
    const lead = lRow as { name: string | null; whatsapp_normalized: string | null; email: string | null; meta: unknown; trial_attended_at: string | null };

    let cTeacherId: string | null = null;
    if (!cCloserId) {
      const { data: tRow } = await sbC.from("teachers").select("id").eq("user_id", user.id).maybeSingle();
      cTeacherId = (tRow as { id: string } | null)?.id ?? null;
    }
    let closerName: string | undefined;
    if (cCloserId) {
      const { data: cu } = await sbC.from("users").select("full_name").eq("id", cCloserId).maybeSingle();
      closerName = (cu as { full_name: string | null } | null)?.full_name ?? "";
    }

    let sent: { ok: boolean; reason?: string };
    if (!lead.whatsapp_normalized && !lead.email) {
      await cancelPendingFollowups(leadId, "offer_sent").catch(() => 0);
      sent = { ok: false, reason: "no_contact_on_lead" };
    } else {
      const sched = await schedulePostTrialFollowup({
        leadId,
        kind: "enviar_enlace",
        delayMs: OFFER_DEBOUNCE_MS,
        context: {
          inicial: true, planClub: true, packLink: PLAN_CLUB.url, packLabel: PLAN_CLUB.name,
          ...(closerName !== undefined ? { closerName } : {}),
        },
      }).catch(e => ({ ok: false, reason: e instanceof Error ? e.message : "schedule_failed" }));
      sent = sched.ok ? { ok: true } : { ok: false, reason: sched.reason ?? "schedule_failed" };
    }

    const existingMeta = (lead.meta && typeof lead.meta === "object") ? lead.meta as Record<string, unknown> : {};
    await sbC.from("leads").update({
      status:            "trial_attended",
      trial_attended_at: lead.trial_attended_at ?? new Date().toISOString(),
      next_contact_date: new Date(Date.now() + 3 * 24 * 3600_000).toISOString(),
      meta: {
        ...existingMeta,
        awaiting_payment_confirmation_since: new Date().toISOString(),
        last_offered_pack:    "plan_club",
        last_offered_payment: "flexible",
      },
    }).eq("id", leadId);

    await sbC.from("lead_timeline").insert({
      lead_id: leadId,
      type: "agent_note",
      author: "system",
      content: `🗣️ Oferta ${PLAN_CLUB.name} enviada: ${PLAN_CLUB.priceMonth} €/mes · Club, SCHULE y HANS, sin clases privadas ni garantía${sent.ok ? " · WhatsApp y email programados (salen en unos minutos)" : ` · ⚠️ NO programado (${sent.reason ?? "error"})`}`,
      metadata: { kind: "offer_sent", category: "plan_club", url: PLAN_CLUB.url, teacher_id: cTeacherId, closer_id: cCloserId, ok: sent.ok },
    });

    if (cCloserId) {
      await logCloserAction({
        closerId: cCloserId, leadId, tipo: "whatsapp",
        contenido: `Oferta ${PLAN_CLUB.name} enviada · ${PLAN_CLUB.priceMonth} €/mes`,
        resultado: "enlace_inscripcion",
      }).catch(() => {});
    } else {
      await registerContact({
        leadId,
        actor: await actorFromPanelUser(user),
        actionType: "enviar_enlace",
        channel: "whatsapp",
        note: `Oferta ${PLAN_CLUB.name} · ${PLAN_CLUB.priceMonth} €/mes`,
      });
    }

    return NextResponse.json({ ok: true, url: PLAN_CLUB.url, waSent: sent.ok, waReason: sent.ok ? null : (sent.reason ?? "error") });
  }

  // ── Dúo / Trío (Gelfis 2026-10-31) ──────────────────────────────────
  // Rama propia: el enlace es la URL /g/ del sitio raíz (no Stripe-
  // checkout de esta app) y el mensaje viene del preview editable del
  // profesor. El lead paga su parte y reenvía el MISMO enlace a sus
  // compañeros (grp compartido → emparejados en Stripe metadata).
  if ((category as string) === "grupo") {
    const format = body.format as GroupFormat | undefined;
    const lvl    = body.lvl as GroupLevelId | undefined;
    const r      = Number(body.r) as GroupRitmo;
    const rawMsg = typeof body.message === "string" ? body.message.trim() : "";

    if (format !== "duo" && format !== "trio") return NextResponse.json({ error: "invalid_format" }, { status: 400 });
    if (!lvl || !GROUP_LEVELS.some(l => l.id === lvl)) return NextResponse.json({ error: "invalid_lvl" }, { status: 400 });
    if (r !== 2 && r !== 3 && r !== 4) return NextResponse.json({ error: "invalid_ritmo" }, { status: 400 });

    const url = buildGroupUrl(format, lvl, r, leadId);
    // El profesor puede editar el mensaje, pero el enlace /g/ debe
    // sobrevivir a la edición — sin él el lead no puede pagar.
    const message = rawMsg.includes("aprender-aleman.de/g/") ? rawMsg : null;
    if (!message) return NextResponse.json({ error: "message_missing_link", url }, { status: 400 });

    const sbG = supabaseAdmin();
    // CRM Closer F4: el closer usa esta MISMA ruta (la suya era una copia
    // divergente). Su identidad va en closer_id (098 hizo teacher_id
    // nullable para esto).
    let gTeacherId: string | null = null;
    const gCloserId: string | null = user.role === "closer" ? user.id : null;
    if (!gCloserId) {
      const { data: tRow } = await sbG.from("teachers").select("id").eq("user_id", user.id).maybeSingle();
      if (!tRow) return NextResponse.json({ error: "teacher_not_found" }, { status: 404 });
      gTeacherId = (tRow as { id: string }).id;
    }
    const { data: lRow } = await sbG
      .from("leads").select("name, whatsapp_normalized, meta, trial_attended_at").eq("id", leadId).maybeSingle();
    if (!lRow) return NextResponse.json({ error: "lead_not_found" }, { status: 404 });
    const lead = lRow as { name: string | null; whatsapp_normalized: string | null; meta: unknown; trial_attended_at: string | null };

    const priceMonth = GROUP_PRICES[format][lvl][r];
    const sessions   = GROUP_SESSIONS[lvl];
    const label      = `${GROUP_FORMAT_LABELS[format]} ${GROUP_LEVELS.find(l => l.id === lvl)!.label} · ${r}/sem`;

    await sbG.from("ofertas_enviadas").insert({
      lead_id:        leadId,
      teacher_id:     gTeacherId,
      closer_id:      gCloserId,
      meta:           lvl,
      ritmo:          `${format}_${r}sem`,
      tipo_pago:      "suscripcion",
      clases_totales: sessions,
      clases_por_mes: r * 4,
      importe_cents:  priceMonth * 100,
      // URL exacta enviada — el grp lleva el mes, regenerarla otro mes
      // crearía un grupo distinto (migración 152, botón Copiar enlace).
      checkout_url:   url,
    });

    // WhatsApp al lead — mismo kind whitelisted que la oferta individual.
    // Closer (Gelfis 2026-12-08): también automático desde el número de la
    // academia (antes manual desde el móvil del closer — los leads desconfiaban).
    // Gelfis 2026-12-03 (caso Mar): el profe ya no envía al instante. Se
    // programa con unos minutos de espera; si corrige la oferta (o había un
    // "Asistió" pendiente), se reemplaza y el lead recibe solo la última.
    // Solo WhatsApp, como antes: sin email ni recordatorio +24 h.
    let wa: { ok: boolean; reason?: string };
    if (!lead.whatsapp_normalized) {
      await cancelPendingFollowups(leadId, "offer_sent").catch(() => 0);
      wa = { ok: false, reason: "no_whatsapp_on_lead" };
    } else {
      const sched = await schedulePostTrialFollowup({
        leadId,
        kind: "enviar_enlace",
        delayMs: OFFER_DEBOUNCE_MS,
        context: { inicial: true, grupo: true, packLink: url, message, packLabel: label },
      }).catch(e => ({ ok: false, reason: e instanceof Error ? e.message : "schedule_failed" }));
      wa = sched.ok ? { ok: true } : { ok: false, reason: sched.reason ?? "schedule_failed" };
    }

    // Lead a trial_attended + awaiting payment (espejo reducido de
    // markTrialAttendedAwaitingConversion, sin sus mensajes automáticos).
    const existingMeta = (lead.meta && typeof lead.meta === "object") ? lead.meta as Record<string, unknown> : {};
    await sbG.from("leads").update({
      status:            "trial_attended",
      // No pisar la hora original: el bono de 48h y la rotación del
      // closer cuelgan de ella (un re-envío la reseteaba).
      trial_attended_at: lead.trial_attended_at ?? new Date().toISOString(),
      next_contact_date: new Date(Date.now() + 3 * 24 * 3600_000).toISOString(),
      meta: {
        ...existingMeta,
        awaiting_payment_confirmation_since: new Date().toISOString(),
        last_offered_pack:    `${format}_${lvl}`,
        last_offered_payment: "flexible",
      },
    }).eq("id", leadId);

    await sbG.from("lead_timeline").insert({
      lead_id: leadId,
      type: "agent_note",
      author: "system",
      content: `👥 Oferta ${label} enviada: ${priceMonth} €/mes/persona · ${sessions} sesiones de 90 min${wa.ok ? " · WhatsApp programado (sale en unos minutos)" : ` · ⚠️ WhatsApp NO programado (${wa.reason ?? "error"})`}`,
      metadata: { kind: "offer_sent", category: "grupo", format, lvl, ritmo: r, url, wa_ok: wa.ok },
    });

    if (gCloserId) {
      // Atribución de comisión: acciones_closer (el espejo crea la fila
      // de lead_contacts — no duplicar con registerContact).
      await logCloserAction({
        closerId: gCloserId, leadId, tipo: "whatsapp",
        contenido: `Oferta ${label} enviada · ${priceMonth} €/mes/persona`,
        resultado: "enlace_inscripcion",
      }).catch(() => {});
    } else {
      await registerContact({
        leadId,
        actor: await actorFromPanelUser(user),
        actionType: "enviar_enlace",
        channel: "whatsapp",
        note: `Oferta ${label} · ${priceMonth} €/mes/persona`,
      });
    }

    return NextResponse.json({ ok: true, url, waSent: wa.ok, waReason: wa.ok ? null : (wa.reason ?? "error") });
  }

  let meta: string;
  let ritmo: string | null = null;
  let tipo_pago: "suscripcion" | "unico";
  let clases_totales: number;
  let clases_por_mes: number | null = null;
  let importe_cents: number;
  let monthlyPriceCents: number | null = null;
  let packLabel: string | undefined;
  let packId: string;
  let paymentType: PaymentType;
  let productName: string;
  let metaLabel: string;
  let ritmoLabel: string;
  let fechaLlegada: string;
  let isOneTime = false;
  // Detalle del plan para el mensaje del closer (una línea por dato).
  let planLines: string[] = [];

  // Use catalog prices when active (v2+), otherwise fall back to constants
  const useCatalog = await isCatalogActive();
  const catRitmos = useCatalog ? await getCatalogRitmos() : RITMOS;
  const catOneTime = useCatalog ? await getCatalogOneTimePacks() : ONE_TIME_PACKS;
  const catKids = useCatalog ? await getCatalogKidsPack() : KIDS_PACK;

  const { data: nivelRow } = await supabaseAdmin().from("leads").select("german_level").eq("id", leadId).maybeSingle();
  const nivel = (nivelRow as { german_level: string | null } | null)?.german_level ?? null;

  if (goalId === "fluidez_total" && (category === "subscription" || category === "one_time") && !fluidezDisponible(nivel)) {
    return NextResponse.json({
      error: `Fluidez Total es solo para quien empieza en el A1 o en el A2, y este lead tiene nivel ${nivel}. Elige su meta directa. Si el nivel está mal, pide que lo corrijan en su ficha.`,
    }, { status: 400 });
  }

  if (category === "subscription") {
    if (!ritmoId || !goalId) return NextResponse.json({ error: "missing_ritmo_or_goal" }, { status: 400 });
    // VIP Express retirado de la venta (Gelfis 2026-12-12).
    if (ritmoId === "vip_express") return NextResponse.json({ error: "plan_retirado" }, { status: 400 });
    const r = catRitmos.find(x => x.id === ritmoId);
    const g = r?.goals.find(x => x.id === goalId);
    if (!r || !g) return NextResponse.json({ error: "invalid_plan" }, { status: 400 });

    const gLabel = goalLabelFor(goalId, nivel);
    meta = goalId;
    ritmo = ritmoId;
    tipo_pago = "suscripcion";
    clases_totales = g.classes;
    clases_por_mes = r.classesPerMonth;
    importe_cents = g.totalCents;
    monthlyPriceCents = r.pricePerMonth * 100;
    packLabel = `${r.emoji} ${r.name} · Meta ${gLabel} · ${g.months} meses`;
    productName = `${r.name} — Meta ${gLabel}`;
    metaLabel = gLabel;
    ritmoLabel = r.name;
    fechaLlegada = computeFechaLlegada(g.months);
    planLines = [
      `📚 ${GOAL_PLAN_NAMES[goalId] ?? gLabel} · ${nivelTxt(goalId, nivel) ?? gLabel}`,
      `🗓️ Ritmo ${r.name}: ${r.classesPerMonth} clases privadas al mes`,
      clubLine(g.classes),
      `💶 ${eur(r.pricePerMonth * 100)}/mes durante ${g.months} meses`,
      `🇩🇪 Llegas a tu ${nivelFinal(goalId, nivel) ?? gLabel} en ${fechaLlegada}`,
    ];
    packId = ritmoId;
    paymentType = "flexible";
  } else if (category === "one_time") {
    if (!goalId) return NextResponse.json({ error: "missing_goal" }, { status: 400 });
    const p = catOneTime.find(x => x.id === goalId);
    if (!p) return NextResponse.json({ error: "invalid_pack" }, { status: 400 });

    const pName = oneTimeNameFor(p, nivel);
    const classes = ONE_TIME_CLASSES[goalId] ?? 32;
    const refMonths = Math.ceil(classes / ESTANDAR_CLASSES_PER_MONTH);

    meta = goalId;
    tipo_pago = "unico";
    clases_totales = classes;
    importe_cents = p.priceCents;
    packLabel = pName;
    productName = pName;
    metaLabel = shortLabel(goalId, nivel) || pName;
    ritmoLabel = "";
    fechaLlegada = computeFechaLlegada(refMonths);
    planLines = [
      `📚 ${GOAL_PLAN_NAMES[goalId] ?? pName} · ${nivelTxt(goalId, nivel) ?? pName}`,
      `💶 Pago único de ${eur(p.priceCents)} · ${classes} clases privadas`,
      clubLine(classes),
      `🇩🇪 Llegas a tu ${nivelFinal(goalId, nivel) ?? pName} en ${fechaLlegada}`,
    ];
    isOneTime = true;
    packId = goalId;
    paymentType = "single";
  } else if (category === "kids") {
    const kids = catKids ?? KIDS_PACK;
    meta = "kids";
    tipo_pago = "unico";
    clases_totales = kids.classes;
    importe_cents = kids.priceCents;
    packLabel = "Pack Kids";
    productName = "Pack Kids — Alemán para niños";
    metaLabel = "Pack Kids";
    ritmoLabel = "";
    fechaLlegada = computeFechaLlegada(6);
    planLines = [
      `📚 Pack Kids · alemán para niños`,
      `💶 ${eur(kids.priceCents)} · ${kids.classes} clases`,
    ];
    isOneTime = true;
    packId = "kids";
    paymentType = kidsPayment === "flexible" ? "flexible" : "single";
  } else {
    return NextResponse.json({ error: "invalid_category" }, { status: 400 });
  }

  const sb = supabaseAdmin();

  // CRM Closer F4: closer → closer_id; profe → teachers.id.
  let teacherId: string | null = null;
  const closerId: string | null = user.role === "closer" ? user.id : null;
  if (!closerId) {
    const { data: teacherRow } = await sb
      .from("teachers")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!teacherRow) return NextResponse.json({ error: "teacher_not_found" }, { status: 404 });
    teacherId = (teacherRow as { id: string }).id;
  }

  const { data: leadRow } = await sb
    .from("leads")
    .select("email, name")
    .eq("id", leadId)
    .maybeSingle();
  const leadEmail = (leadRow as { email: string | null } | null)?.email;
  const leadName = (leadRow as { name: string | null } | null)?.name;

  const { data: oferta, error: insertErr } = await sb
    .from("ofertas_enviadas")
    .insert({
      lead_id: leadId,
      teacher_id: teacherId,
      closer_id: closerId,
      meta,
      ritmo,
      tipo_pago,
      clases_totales,
      clases_por_mes,
      importe_cents,
    })
    .select("id")
    .single();

  if (insertErr || !oferta) {
    console.error("[send-offer] insert failed:", insertErr);
    return NextResponse.json({ error: "db_error" }, { status: 500 });
  }

  const ofertaId = (oferta as { id: string }).id;

  // Link corto en nuestro dominio — la Checkout Session real se crea
  // cuando el lead visita el link (ver lib/enrollment-checkout.ts).
  const checkoutUrl = buildPagoUrl(ofertaId);

  // Guardar la URL en la oferta (migración 152) — alimenta el botón
  // "Copiar enlace" de la ficha del trial (petición Jonathan 2026-11-07).
  await sb.from("ofertas_enviadas").update({ checkout_url: checkoutUrl }).eq("id", ofertaId);

  await sb.from("lead_timeline").insert({
    lead_id: leadId,
    type: "agent_note",
    author: "system",
    content: `📦 Oferta enviada: ${packLabel} · ${(importe_cents / 100).toLocaleString("es-ES")} € · ${clases_totales} clases${clases_por_mes ? ` (${clases_por_mes}/mes)` : ""}`,
    metadata: {
      kind: "offer_sent",
      oferta_id: ofertaId,
      teacher_id: teacherId,
      closer_id: closerId,
      pack_id: packId,
      category,
    },
  });

  const attendedOpts: AttendedOptions = {
    packId: packId as AttendedOptions["packId"],
    paymentType,
    objective: "",
    fullUrl: checkoutUrl,
    ...(packLabel ? { packLabel } : {}),
    metaLabel,
    ritmoLabel,
    fechaLlegada,
    isOneTime,
  };

  // Closer (Gelfis 2026-12-08): WhatsApp + email automáticos desde el
  // número de la academia, con copy propio (ya no se envía a mano).
  if (closerId) {
    const { data: cu } = await sb.from("users").select("full_name").eq("id", closerId).maybeSingle();
    await markTrialAttendedAwaitingConversion(leadId, attendedOpts, {
      closerName: (cu as { full_name: string | null } | null)?.full_name ?? "",
      planLines,
    });
  } else {
    await markTrialAttendedAwaitingConversion(leadId, attendedOpts);
  }

  if (closerId) {
    // Atribución de comisión: acciones_closer (el espejo crea la fila
    // de lead_contacts — no duplicar con registerContact).
    await logCloserAction({
      closerId, leadId, tipo: "whatsapp",
      contenido: `Oferta enviada: ${packLabel} · ${(importe_cents / 100).toLocaleString("es-ES")} €`,
      resultado: "enlace_inscripcion",
    }).catch(() => {});
  } else {
    await registerContact({
      leadId,
      actor: await actorFromPanelUser(user),
      actionType: "enviar_enlace",
      channel: "whatsapp",
      note: `Oferta: ${packLabel} · ${(importe_cents / 100).toLocaleString("es-ES")} €`,
    });
  }

  return NextResponse.json({ ok: true, ofertaId, checkoutUrl });
}
