import { getStripeClient } from "./stripe";

/**
 * Fin de las suscripciones por cuotas (Gelfis 2026-12-15).
 *
 * Los planes mensuales se venden con un número fijo de cuotas, pero Stripe
 * Checkout crea la suscripción sin fecha de fin: seguiría cobrando después
 * de la última. Al inscribirse el alumno se le pone cancel_at justo donde
 * empezaría el mes siguiente a su última cuota.
 *
 * Si luego hay una pausa o una cuota impagada, la fecha se mueve a mano.
 */

/** 32 clases a 6 al mes = 6 cuotas (misma cuenta que trial-packs y el checkout). */
export function cuotasDelPlan(clasesTotales: number | null | undefined, clasesPorMes: number | null | undefined): number | null {
  if (!clasesTotales || clasesTotales <= 0 || !clasesPorMes || clasesPorMes <= 0) return null;
  return Math.ceil(clasesTotales / clasesPorMes);
}

/**
 * Fin del periodo de la última cuota, en segundos Unix. Cae exactamente en
 * un corte de facturación (mismo día y hora UTC que el ancla, o el último
 * día del mes si no existe): fuera de él, Stripe prorratearía la última cuota.
 */
export function finDeCuotas(anclaSec: number, cuotas: number): number {
  const a = new Date(anclaSec * 1000);
  const ultimoDia = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + cuotas + 1, 0)).getUTCDate();
  return Date.UTC(
    a.getUTCFullYear(), a.getUTCMonth() + cuotas, Math.min(a.getUTCDate(), ultimoDia),
    a.getUTCHours(), a.getUTCMinutes(), a.getUTCSeconds(),
  ) / 1000;
}

/** Pone la fecha de fin. Best-effort: nunca debe romper un alta ya pagada. */
export async function programarFinSuscripcion(opts: {
  subscriptionId: string | null | undefined;
  cuotas: number | null;
  account: "us" | "de";
}): Promise<void> {
  if (!opts.subscriptionId || !opts.cuotas) {
    console.error("[subscription-end] CRITICAL: suscripción sin fecha de fin, faltan datos", opts);
    return;
  }
  try {
    const stripe = getStripeClient(opts.account);
    const sub = await stripe.subscriptions.retrieve(opts.subscriptionId);
    if (sub.cancel_at || sub.cancel_at_period_end || sub.status === "canceled") return;
    const fin = finDeCuotas(sub.billing_cycle_anchor, opts.cuotas);
    await stripe.subscriptions.update(sub.id, {
      ...(fin * 1000 > Date.now() ? { cancel_at: fin } : { cancel_at_period_end: true }),
      proration_behavior: "none",
    });
  } catch (err) {
    console.error(`[subscription-end] CRITICAL: ${opts.subscriptionId} quedó sin fecha de fin:`, err instanceof Error ? err.message : err);
  }
}
