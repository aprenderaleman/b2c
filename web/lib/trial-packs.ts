/**
 * Catálogo de planes que el profesor ofrece al lead tras la clase de
 * prueba.
 *
 * Dos modalidades:
 *   1. Suscripciones mensuales — 5 ritmos × 5 metas = 25 combos.
 *      URL = ritmo.baseUrl + ?client_reference_id=<goal.refId>
 *   2. Pagos únicos por meta — 5 opciones con URL directa.
 *   3. Kids — pack especial con pago único / flexible.
 *
 * Regla de clases (Gelfis, 2026-09-21; corrección 2026-10-02): la meta es
 * el nivel al que LLEGA el estudiante, y las clases son las del CURSO de
 * ese nivel. Cursos: A1 = 32, A2 = 32, B1 = 48, B2 = 48, C1 = 60.
 *   a1_a2         → UN curso: A1 si parte de cero, A2 si ya sabe A1 ... 32 clases
 *   b1            → llega a B1 (curso B1) .......... 48 clases (antes 32 — fix Gelfis: Viajero+B1 = 8 meses)
 *   b2            → llega a B2 (curso B2) .......... 48 clases
 *   c1            → llega a C1 (curso C1) .......... 60 clases (antes 48, Gelfis 2026-12-16)
 *   fluidez_total → 3 cursos: A1+A2+B1 o A2+B1+B2 .. 92 clases (solo quien empieza en el curso A1 o A2)
 * Un plan cubre 1 o 3 niveles, nunca 2. Los meses de suscripción se derivan
 * de las clases (redondeo hacia arriba) — el número de clases manda.
 */

// ── Ritmos (suscripciones mensuales) ─────────────────────────────────

export type RitmoId = "starter" | "viajero" | "estandar" | "intensivo" | "vip_express";
export type GoalId  = "a1_a2" | "b1" | "b2" | "c1" | "fluidez_total";

export const GOAL_CLASSES: Record<GoalId, number> = {
  a1_a2:         32,
  b1:            48,
  b2:            48,
  c1:            60,
  fluidez_total: 92,
};

export const GOAL_LABELS: Record<GoalId, string> = {
  a1_a2:         "A1 o A2",
  b1:            "B1",
  b2:            "B2",
  c1:            "C1",
  fluidez_total: "Fluidez Total",
};

/** ¿El lead declaró saber ya al menos A1? (A0, "unsure", vacío → no). */
export function knowsA1(leadLevel: string | null | undefined): boolean {
  return /^(A1|A2|B1|B2|C1|C2)/.test((leadLevel ?? "").trim().toUpperCase());
}

/**
 * Nivel que promete el plan "Arranque Alemania" a ESTE lead (Gelfis
 * 2026-12-16): las 32 clases son un curso → A1 si parte de cero, A2 si ya
 * sabe A1. Misma regla que el certificado de Garantía.
 */
export function arranqueNivel(leadLevel: string | null | undefined): "A1" | "A2" {
  return knowsA1(leadLevel) ? "A2" : "A1";
}

/**
 * Fluidez Total solo se ofrece a quien empieza en el curso A1 o en el A2,
 * los mismos que pueden elegir Arranque Alemania (Gelfis 2026-12-16).
 * Nivel desconocido → se permite: decide el profe.
 */
export function fluidezDisponible(leadLevel: string | null | undefined): boolean {
  return !/^(B1|B2|C1|C2)/.test((leadLevel ?? "").trim().toUpperCase());
}

/**
 * Los 3 cursos de Fluidez Total según el punto de partida (Gelfis
 * 2026-12-16): de cero o con A1 → A1+A2+B1 (hasta B1); con A2 → A2+B1+B2
 * (hasta B2).
 */
export function fluidezRuta(leadLevel: string | null | undefined): {
  from: "A0" | "A1" | "A2"; to: "B1" | "B2"; cursos: string[];
} {
  if (/^A2/.test((leadLevel ?? "").trim().toUpperCase())) return { from: "A2", to: "B2", cursos: ["A2", "B1", "B2"] };
  return { from: knowsA1(leadLevel) ? "A1" : "A0", to: "B1", cursos: ["A1", "A2", "B1"] };
}

/** Etiqueta de la meta para un lead concreto. */
export function goalLabelFor(goalId: GoalId, leadLevel: string | null | undefined): string {
  if (goalId === "a1_a2") return arranqueNivel(leadLevel);
  if (goalId === "fluidez_total") {
    const r = fluidezRuta(leadLevel);
    return `Fluidez Total (${r.cursos[0]}→${r.to})`; // siempre 3 niveles: A1→B1 o A2→B2
  }
  return GOAL_LABELS[goalId];
}

/** Nombre del pago único para un lead concreto. */
export function oneTimeNameFor(pack: { id: GoalId; name: string }, leadLevel: string | null | undefined): string {
  if (pack.id === "a1_a2") return `${arranqueNivel(leadLevel)} Arranque Alemania`;
  return pack.id === "fluidez_total" ? goalLabelFor(pack.id, leadLevel) : pack.name;
}

const GOAL_REF_IDS: Record<GoalId, string> = {
  a1_a2:         "goal_a1a2",
  b1:            "goal_b1",
  b2:            "goal_b2",
  c1:            "goal_c1",
  fluidez_total: "goal_zero_to_b1",
};

export type GoalDetail = {
  id:          GoalId;
  label:       string;
  classes:     number;
  months:      number;
  totalCents:  number;
  refId:       string;
};

export type Ritmo = {
  id:              RitmoId;
  name:            string;
  emoji:           string;
  pricePerMonth:   number;
  classesPerMonth: number;
  baseUrl:         string;
  goals:           GoalDetail[];
};

type RitmoBase = Omit<Ritmo, "goals">;

function withGoals(r: RitmoBase): Ritmo {
  const goals = (Object.keys(GOAL_CLASSES) as GoalId[]).map((id): GoalDetail => {
    const classes = GOAL_CLASSES[id];
    const months  = Math.ceil(classes / r.classesPerMonth);
    return {
      id,
      label:      GOAL_LABELS[id],
      classes,
      months,
      totalCents: months * r.pricePerMonth * 100,
      refId:      GOAL_REF_IDS[id],
    };
  });
  return { ...r, goals };
}

export const RITMOS: Ritmo[] = [
  // Starter (Gelfis 2026-12-16): mismas condiciones que el resto, 4 clases/mes.
  withGoals({
    id: "starter",
    name: "Starter",
    emoji: "🌱",
    pricePerMonth: 195,
    classesPerMonth: 4,
    baseUrl: "https://buy.stripe.com/8x2aEQaPr6Ly5JRd9t0co1z",
  }),
  withGoals({
    id: "viajero",
    name: "Viajero",
    emoji: "🌍",
    pricePerMonth: 290,
    classesPerMonth: 6,
    baseUrl: "https://buy.stripe.com/6oU4gse1Dd9Wa07glF0co1g",
  }),
  withGoals({
    id: "estandar",
    name: "Estándar",
    emoji: "⭐",
    pricePerMonth: 390,
    classesPerMonth: 8,
    baseUrl: "https://buy.stripe.com/00wdR20aN3zm2xF0mH0co1h",
  }),
  withGoals({
    id: "intensivo",
    name: "Intensivo",
    emoji: "🚀",
    pricePerMonth: 560,
    classesPerMonth: 12,
    baseUrl: "https://buy.stripe.com/4gM5kw6zbfi40pxglF0co1i",
  }),
  withGoals({
    id: "vip_express",
    name: "VIP Express",
    emoji: "👑",
    pricePerMonth: 860,
    classesPerMonth: 16,
    baseUrl: "https://buy.stripe.com/bJeaEQ8Hj0naa077P90co1j",
  }),
];

/**
 * VIP Express retirado de la venta (Gelfis 2026-12-12). Sigue en RITMOS
 * solo para leer planes y ofertas antiguas; lo que se OFRECE es esto.
 */
export const RITMOS_EN_VENTA: Ritmo[] = RITMOS.filter(r => r.id !== "vip_express");
export const isRitmoEnVenta = (id: string | null | undefined): boolean => RITMOS_EN_VENTA.some(r => r.id === id);

// ── Pagos únicos por meta ────────────────────────────────────────────

export type OneTimePack = {
  id:         GoalId;
  name:       string;
  classes:    number;
  priceCents: number;
  url:        string;
};

export const ONE_TIME_PACKS: OneTimePack[] = [
  { id: "a1_a2",         name: "A1 o A2 Arranque Alemania",     classes: GOAL_CLASSES.a1_a2,         priceCents: 142_000, url: "https://buy.stripe.com/fZu4gsaPr9XKc8f9Xh0co1k" },
  { id: "b1",            name: "B1 Tu B1 Garantizado",     classes: GOAL_CLASSES.b1,            priceCents: 206_000, url: "https://buy.stripe.com/dRmeV64r32vi0px5H10co1l" },
  { id: "b2",            name: "B2 Nivel Avanzado",        classes: GOAL_CLASSES.b2,            priceCents: 206_000, url: "https://buy.stripe.com/6oU8wI2iV6Lygov2uP0co1m" },
  { id: "c1",            name: "C1 Nivel Profesional",     classes: GOAL_CLASSES.c1,            priceCents: 275_000, url: "https://buy.stripe.com/14AeV69Ln2vi5JR2uP0co1p" },
  { id: "fluidez_total", name: "Fluidez Total",    classes: GOAL_CLASSES.fluidez_total, priceCents: 412_000, url: "https://buy.stripe.com/aFaaEQ3mZ7PC2xF5H10co1q" },
];

// ── Kids ─────────────────────────────────────────────────────────────

export const KIDS_PACK = {
  id: "kids" as const,
  name: "Pack Kids",
  classes: 24,
  priceCents: 89_000,
  urlSingle:   "https://buy.stripe.com/4gMeV68Hj5Hu8W3d9t0co0o",
  urlFlexible: "https://buy.stripe.com/3cIaEQ1eR5Hu7RZ5H10co0q",
  labels: {
    single:   "Pago único (890 €)",
    flexible: "Paga durante tu formación (305 € × 3)",
  },
};

// ── Helpers para construir URL ────────────────────────────────────────

export function buildSubscriptionUrl(ritmo: Ritmo, goal: GoalDetail): string {
  return `${ritmo.baseUrl}?client_reference_id=${goal.refId}`;
}

// ── Backward-compat types used by attended API, compensation, etc. ──

export type PackId =
  | "starter" | "viajero" | "estandar" | "intensivo" | "vip_express"
  | "a1_a2" | "b1" | "b2" | "c1" | "fluidez_total"
  | "kids";

export type PaymentType = "single" | "flexible" | "extended";

export type PlanCategory = "subscription" | "one_time" | "kids";

export type Pack = {
  id:           PackId;
  name:         string;
  category:     PlanCategory;
  classes:      number;
  priceCents:   number;
  bestFor:      string[];
  urlSingle:    string;
  urlFlexible:  string;
  urlExtended?: string;
  labels: {
    single:    string;
    flexible:  string;
    extended?: string;
  };
};

export const TRIAL_PACKS: Pack[] = [
  ...RITMOS.map((r): Pack => ({
    id:         r.id,
    name:       `${r.emoji} ${r.name} (${r.classesPerMonth} clases/mes)`,
    category:   "subscription",
    classes:    r.classesPerMonth,
    priceCents: r.pricePerMonth * 100,
    bestFor:    [],
    urlSingle:  r.baseUrl,
    urlFlexible: r.baseUrl,
    labels: { single: `${r.pricePerMonth} €/mes`, flexible: `${r.pricePerMonth} €/mes` },
  })),
  ...ONE_TIME_PACKS.map((p): Pack => ({
    id:         p.id,
    name:       p.name,
    category:   "one_time",
    classes:    p.classes,
    priceCents: p.priceCents,
    bestFor:    [],
    urlSingle:  p.url,
    urlFlexible: p.url,
    labels: { single: `Pago único (${(p.priceCents / 100).toLocaleString("es-ES")} €)`, flexible: `Pago único` },
  })),
  {
    id:         "kids",
    name:       "Pack Kids",
    category:   "kids",
    classes:    24,
    priceCents: 89_000,
    bestFor:    [],
    urlSingle:  KIDS_PACK.urlSingle,
    urlFlexible: KIDS_PACK.urlFlexible,
    labels:     KIDS_PACK.labels,
  },
];

export function getPack(id: PackId): Pack | null {
  return TRIAL_PACKS.find(p => p.id === id) ?? null;
}

export function packUrl(pack: Pack, payment: PaymentType): string {
  if (payment === "extended" && pack.urlExtended) return pack.urlExtended;
  if (payment === "flexible") return pack.urlFlexible;
  return pack.urlSingle;
}

export type ScheduleType = "fixed" | "changing";
export type LearningGoal = "one_level" | "confidence";

export function recommendPacks(
  schedule: ScheduleType,
  goal:     LearningGoal,
): [PackId, PackId] {
  if (schedule === "changing") {
    return ["viajero", "intensivo"];
  }
  if (goal === "one_level") {
    return ["estandar", "a1_a2"];
  }
  return ["intensivo", "fluidez_total"];
}

/** Override por env var (PACK_URL_<PACKID>_<SINGLE|FLEXIBLE>) — sin redeploy. */
export function getPackUrlWithOverride(packId: PackId, payment: PaymentType): string {
  const envKey = `PACK_URL_${packId.toUpperCase()}_${payment.toUpperCase()}`;
  const fromEnv = process.env[envKey];
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  const pack = getPack(packId);
  return pack ? packUrl(pack, payment) : "";
}
