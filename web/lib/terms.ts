/**
 * Versión vigente de los Términos y Condiciones (FASE 2 legal,
 * Linguify Global LLC). El identificador debe coincidir con el
 * `data-legal-version` que despliega aprender-aleman.de en sus páginas
 * legales — es la clave contra la que se registra cada aceptación
 * (terms_acceptances, migración 124) y contra la que se notificarán
 * modificaciones futuras (§17.5 silence rule).
 *
 * Al publicar una nueva versión de TyC: actualizar SOLO estas
 * constantes — el resto del pipeline (checkout, webhook) las arrastra.
 */

export const TERMS_VERSION   = "condiciones-es-v2.2";
export const TERMS_URL       = "https://aprender-aleman.de/condiciones";

/**
 * Cláusula de pausas (Gelfis 2026-12-16, §6.2 de condiciones v2.2): quien
 * pausa un mes o más pierde la Garantía de Nivel. Solo para inscripciones
 * desde esta fecha (YYYY-MM-DD): los certificados anteriores prometen que una
 * pausa acordada no la rompe, y el §17.5 exige consentimiento para cambiarlo.
 *
 * null = sin activar. Activada el 2026-12-16 junto con TERMS_VERSION v2.2, con
 * el texto ya publicado en aprender-aleman.de; fecha = día siguiente.
 */
export const PAUSE_CLAUSE_SINCE: string | null = "2026-12-17";

export function pausaAnulaGarantia(
  fechaInscripcion: Date | string | null | undefined,
  since: string | null = PAUSE_CLAUSE_SINCE,
): boolean {
  if (!since || !fechaInscripcion) return false;
  const d = typeof fechaInscripcion === "string" ? fechaInscripcion : fechaInscripcion.toISOString();
  return d.slice(0, 10) >= since;
}

export const PRIVACY_VERSION = "privacidad-es-v2.0";
export const PRIVACY_URL     = "https://aprender-aleman.de/privacidad";

/**
 * Texto mostrado junto al checkbox de TyC en Stripe Checkout
 * (custom_text.terms_of_service_acceptance). Incluye la cláusula §10.2
 * de inicio inmediato: al marcar el checkbox el alumno acepta TyC Y
 * solicita expresamente el inicio del servicio dentro de la ventana de
 * desistimiento — ambos consentimientos quedan probados con el mismo
 * acto, registrado por Stripe y volcado a terms_acceptances vía
 * webhook. Límite de Stripe: 1200 caracteres.
 */
// Wording acordado con la sesión legal 2026-08-31 (declaración
// compuesta TyC + privacidad + §10.2 en un solo checkbox obligatorio).
export const TERMS_CHECKOUT_TEXT =
  `He leído y acepto los [Términos y condiciones](${TERMS_URL}) y la ` +
  `[Política de privacidad](${PRIVACY_URL}). Solicito expresamente que el servicio ` +
  `comience de inmediato y confirmo que, si desisto en el plazo de 14 días (§10.2), ` +
  `deberé pagar la parte proporcional ya prestada hasta la comunicación del ` +
  `desistimiento, y que el derecho de desistimiento se extingue cuando el servicio ` +
  `se haya ejecutado completamente.`;
