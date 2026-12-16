import { PLAN_CLUB_BONO_CENTS, PLAN_CLUB_BONO_KEY } from "./plan-club";
import { supabaseAdmin } from "./supabase";
import { isCatalogActive, getActiveCatalog, getBonoCents as catalogBonoCents, getEffectiveBonusLadder } from "./catalog";
import { getTeacherCommission } from "./teacher-commission";

type RegisterOpts = {
  teacherId: string;
  studentId: string;
  amountCents: number;
  currency: string;
  stripePiId: string;
  stripeInvoiceId?: string | null;
  escenario?: string;
};

/** Cuotas de un mismo estudiante por las que el profe cobra comisión mensual. */
export const MAX_CUOTAS_CON_COMISION = 6;

export async function registerCommission(opts: RegisterOpts): Promise<number> {
  const sb = supabaseAdmin();

  const { data: teacher } = await sb
    .from("teachers")
    .select("user_id")
    .eq("id", opts.teacherId)
    .maybeSingle();
  if (!teacher) {
    console.warn("[commission-engine] teacher not found:", opts.teacherId);
    return 0;
  }
  const teacherUserId = (teacher as { user_id: string }).user_id;

  // % efectivo: la comisión ACORDADA con el profe (users.comision_pct,
  // número libre desde 2026-11-26) o, si no hay acuerdo, la de su rango.
  const commission = await getTeacherCommission(teacherUserId);
  const rango = commission.custom ? `acordado/${commission.rango}` : commission.rango;
  const pct = commission.pct;

  const commissionCents = Math.round(opts.amountCents * pct / 100);
  if (commissionCents <= 0) return 0;

  // Tope (Gelfis 2026-12-12): la comisión mensual se paga durante los
  // primeros 6 meses de cada estudiante, es decir, en sus 6 primeras cuotas.
  // Los ajustes manuales (escenario "ajuste…") no cuentan como cuota.
  const { data: previas } = await sb
    .from("comisiones")
    .select("escenario")
    .eq("student_id", opts.studentId)
    .eq("usuario_id", teacherUserId)
    .eq("tipo", "conversion")
    .gt("monto_cents", 0);
  const cuotasPagadas = (previas ?? []).filter(r => !String((r as { escenario: string | null }).escenario ?? "").startsWith("ajuste")).length;
  if (cuotasPagadas >= MAX_CUOTAS_CON_COMISION) {
    console.log(`[commission-engine] tope de ${MAX_CUOTAS_CON_COMISION} cuotas alcanzado: student ${opts.studentId}, teacher ${opts.teacherId}`);
    return 0;
  }

  const mes = new Date().toISOString().slice(0, 7) + "-01";

  const { data: comision, error: insertErr } = await sb
    .from("comisiones")
    .insert({
      student_id: opts.studentId,
      usuario_id: teacherUserId,
      rol: "teacher",
      tipo: "conversion",
      monto_cents: commissionCents,
      stripe_payment_intent_id: opts.stripePiId,
      stripe_invoice_id: opts.stripeInvoiceId ?? null,
      base_amount_cents: opts.amountCents,
      comision_pct: pct,
      escenario: opts.escenario ?? "E1",
      mes,
      pagado: false,
    })
    .select("id")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505") {
      console.log("[commission-engine] idempotent skip:", opts.stripePiId, teacherUserId);
      return 0;
    }
    console.error("[commission-engine] insert failed:", insertErr);
    return 0;
  }

  const { error: rpcErr } = await sb.rpc("recompute_teacher_month", {
    p_teacher_id: opts.teacherId,
    p_any_date_in_month: new Date().toISOString(),
  });
  if (rpcErr) console.error("[commission-engine] recompute failed:", rpcErr);

  console.log(`[commission-engine] ${rango} ${pct}% on ${opts.amountCents}¢ = ${commissionCents}¢ for teacher ${opts.teacherId}`);
  return commissionCents;
}

/**
 * Bono de cierre: monto fijo al confirmarse el primer pago de cada conversión.
 * Idempotente: UNIQUE(stripe_payment_intent_id, usuario_id) previene duplicados.
 */
/**
 * Ritmo/pago → clave de config del bono. Decisión Gelfis 2026-09-27: el
 * bono escala con lo que vende el profe (Starter 15 · Viajero 25 · Estándar 35 ·
 * Intensivo 50 · VIP Express 75 · pago único 150). `bono_cierre_cents`
 * queda como fallback si el ritmo no se reconoce.
 */
export function bonoCierreKey(ritmo: string | null | undefined, tipoPago: string | null | undefined): string {
  if (tipoPago && tipoPago !== "suscripcion") return "pago_unico";
  const r = (ritmo ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (r === "starter" || r === "viajero" || r === "estandar" || r === "intensivo" || r === "vip_express") return r;
  return "default";
}

export async function resolveBonoCierreCents(
  sb: ReturnType<typeof supabaseAdmin>,
  ritmo: string | null | undefined,
  tipoPago: string | null | undefined,
): Promise<{ cents: number; key: string }> {
  // When catalog is active, read bonos from catalog tables
  if (await isCatalogActive()) {
    const cat = await getActiveCatalog();
    const key = bonoCierreKey(ritmo, tipoPago);
    const slug = key === "default" ? "estandar" : key;
    const cents = catalogBonoCents(cat, slug);
    return { cents: cents || 5000, key };
  }

  const key = bonoCierreKey(ritmo, tipoPago);
  const claves = key === "default" ? ["bono_cierre_cents"] : [`bono_cierre_${key}_cents`, "bono_cierre_cents"];
  const { data } = await sb.from("config_comisiones").select("clave, valor").in("clave", claves);
  const rows = (data ?? []) as { clave: string; valor: string }[];
  const pick = claves.map((c) => rows.find((r) => r.clave === c)).find(Boolean);
  return { cents: Math.round(Number(pick?.valor ?? 5000)), key };
}

export async function registerBonoCierre(opts: {
  teacherId: string;
  studentId: string;
  stripePiId: string;
  studentName: string;
  mes?: string;
  /** Ritmo de la oferta aceptada (viajero/estandar/intensivo/vip_express). */
  ritmo?: string | null;
  /** ofertas_enviadas.tipo_pago: "suscripcion" o pago único. */
  tipoPago?: string | null;
}): Promise<number> {
  const sb = supabaseAdmin();

  const { data: teacher } = await sb
    .from("teachers")
    .select("user_id")
    .eq("id", opts.teacherId)
    .maybeSingle();
  if (!teacher) return 0;
  const teacherUserId = (teacher as { user_id: string }).user_id;

  let { cents: bonoCents, key: bonoKey } = await resolveBonoCierreCents(sb, opts.ritmo, opts.tipoPago);
  if (bonoCents <= 0) return 0;

  // Escalera de bonos (Gelfis, desde nov 2026): a partir de la N.ª venta del
  // mes (threshold, hoy 4) el bono se multiplica (multiplier, hoy ×2). Se usa
  // la ladder de la versión de catálogo vigente por fecha, no el flag.
  const ladder = await getEffectiveBonusLadder();
  if (ladder) {
    const mes = opts.mes ?? new Date().toISOString().slice(0, 7) + "-01";
    const { count } = await sb
      .from("comisiones")
      .select("id", { count: "exact", head: true })
      .eq("usuario_id", teacherUserId)
      .eq("tipo", "bono_cierre")
      // El bono del Plan Club no cuenta como venta para la escalera.
      .neq("escenario", `bono_cierre:${PLAN_CLUB_BONO_KEY}`)
      .eq("mes", mes);
    const salesThisMonth = (count ?? 0) + 1;
    if (salesThisMonth >= ladder.threshold && Number(ladder.multiplier) > 1) {
      bonoCents = Math.round(bonoCents * Number(ladder.multiplier));
      console.log(`[commission-engine] bono ladder: venta ${salesThisMonth} del mes → ×${ladder.multiplier}`);
    }
  }

  const piKey = `bono_cierre_${opts.stripePiId}`;
  const mes = opts.mes ?? new Date().toISOString().slice(0, 7) + "-01";

  const { data: comision, error: insertErr } = await sb
    .from("comisiones")
    .insert({
      student_id: opts.studentId,
      usuario_id: teacherUserId,
      rol: "teacher",
      tipo: "bono_cierre",
      monto_cents: bonoCents,
      stripe_payment_intent_id: piKey,
      base_amount_cents: 0,
      comision_pct: 0,
      // "bono_cierre:<ritmo>" — la factura PDF muestra el ritmo premiado.
      escenario: bonoKey === "default" ? "bono_cierre" : `bono_cierre:${bonoKey}`,
      mes,
      pagado: false,
    })
    .select("id")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505") {
      console.log("[commission-engine] bono_cierre idempotent skip:", opts.stripePiId);
      return 0;
    }
    console.error("[commission-engine] bono_cierre insert failed:", insertErr);
    return 0;
  }

  const { error: rpcErr } = await sb.rpc("recompute_teacher_month", {
    p_teacher_id: opts.teacherId,
    p_any_date_in_month: new Date().toISOString(),
  });
  if (rpcErr) console.error("[commission-engine] bono recompute failed:", rpcErr);

  console.log(`[commission-engine] bono_cierre ${bonoCents}¢ for teacher ${opts.teacherId} (student: ${opts.studentName})`);
  return bonoCents;
}

/**
 * Bono único por vender el Plan Club (30 €). Una sola vez por estudiante
 * (clave idempotente por estudiante, no por pago), sin escalera.
 */
export async function registerBonoPlanClub(opts: {
  teacherId: string; studentId: string; studentName: string;
}): Promise<number> {
  const sb = supabaseAdmin();
  const { data: teacher } = await sb.from("teachers").select("user_id").eq("id", opts.teacherId).maybeSingle();
  if (!teacher) return 0;
  const teacherUserId = (teacher as { user_id: string }).user_id;
  const mes = new Date().toISOString().slice(0, 7) + "-01";
  const { error } = await sb.from("comisiones").insert({
    student_id: opts.studentId,
    usuario_id: teacherUserId,
    rol: "teacher",
    tipo: "bono_cierre",
    monto_cents: PLAN_CLUB_BONO_CENTS,
    stripe_payment_intent_id: `bono_plan_club_${opts.studentId}`,
    base_amount_cents: 0,
    comision_pct: 0,
    escenario: `bono_cierre:${PLAN_CLUB_BONO_KEY}`,
    mes,
    pagado: false,
  });
  if (error) {
    if (error.code !== "23505") console.error("[commission-engine] bono plan club insert failed:", error);
    return 0;
  }
  const { error: rpcErr } = await sb.rpc("recompute_teacher_month", {
    p_teacher_id: opts.teacherId, p_any_date_in_month: new Date().toISOString(),
  });
  if (rpcErr) console.error("[commission-engine] bono plan club recompute failed:", rpcErr);
  console.log(`[commission-engine] bono plan club ${PLAN_CLUB_BONO_CENTS}¢ for teacher ${opts.teacherId} (student: ${opts.studentName})`);
  return PLAN_CLUB_BONO_CENTS;
}

export function isInCommissionWindow(commissionWindowEnd: string | null): boolean {
  if (!commissionWindowEnd) return false;
  return new Date(commissionWindowEnd) > new Date();
}
