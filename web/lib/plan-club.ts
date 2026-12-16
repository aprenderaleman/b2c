/**
 * Plan Club (Gelfis 2026-12-12): opción secundaria para quien no puede
 * pagar un plan con clases privadas. Club de conversación + SCHULE + HANS
 * por 95 €/mes (145 € hasta el 2026-12-16), se cancela cuando el estudiante quiera. SIN clases
 * privadas y SIN Garantía de Nivel. Se cobra con el Payment Link del plan
 * "Habla" de SCHULE; SCHULE da de alta al estudiante aquí
 * (POST /api/internal/club/member).
 */
export const PLAN_CLUB = {
  name: "Plan Club",
  priceMonth: 95,
  url: "https://buy.stripe.com/6oUdR2cXz0na1tB2uP0co1y",
} as const;

/**
 * Bono para el profe que vende el Plan Club (Gelfis 2026-12-12): 30 €,
 * una sola vez, con el primer mes cobrado. Sin comisión mensual, no se
 * duplica con la escalera ni cuenta como venta para alcanzarla.
 */
export const PLAN_CLUB_BONO_CENTS = 3000;
export const PLAN_CLUB_BONO_KEY = "plan_club";

/** Detalle del plan, una línea por dato (WhatsApp y email). */
export const PLAN_CLUB_LINES: string[] = [
  "🗣️ Club de conversación: una clase grupal cada sábado a las 16:00 (hora de Berlín)",
  "📚 SCHULE: lecciones y ejercicios de A1 a C1",
  "🤖 HANS: tu asistente de alemán 24/7",
  `💶 ${PLAN_CLUB.priceMonth} €/mes · cancelas cuando quieras`,
];
export const PLAN_CLUB_NOTA = "Este plan no incluye clases privadas ni Garantía de Nivel.";

/** WhatsApp del enlace del Plan Club. */
export function buildPlanClubWaText(v: { firstName: string; closer?: string }): string {
  return [
    `Hola ${v.firstName} 👋`,
    ``,
    `Aquí tienes tu enlace de inscripción al *${PLAN_CLUB.name}*, con pago seguro a través de Stripe 🔒`,
    ``,
    `*Tu plan*`,
    ...PLAN_CLUB_LINES,
    ``,
    `Inscríbete aquí:`,
    `👉 ${PLAN_CLUB.url}`,
    ``,
    `Después del pago recibes por correo tus accesos y confirmas tu asistencia al Club desde la plataforma.`,
    ``,
    `ℹ️ ${PLAN_CLUB_NOTA}`,
    ``,
    v.closer
      ? `¿Alguna duda? Responde aquí mismo y ${v.closer} te ayuda 😊`
      : `¿Alguna duda? Responde aquí mismo 😊`,
    `— Stiv, Aprender-Aleman.de`,
  ].join("\n");
}
