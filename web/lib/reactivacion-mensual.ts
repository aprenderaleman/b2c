/**
 * Mensaje mensual a leads que asistieron a la clase de prueba en los
 * últimos 30 días y no se inscribieron (Gelfis 2026-12-12, copy A).
 * Sale repartido el primer lunes, martes y miércoles de cada mes.
 */
export const REACTIV_MENSUAL_KIND = "reactiv_mensual";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
  "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function mesBerlin(d = new Date()): { tag: string; nombre: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit",
  }).formatToParts(d).map(x => [x.type, x.value])) as Record<string, string>;
  return { tag: `${p.year}-${p.month}`, nombre: MESES[Number(p.month) - 1] };
}

export function reactivMensualWhatsapp(firstName: string, mes: string): string {
  return [
    firstName ? `¡Hola ${firstName}! 👋` : `¡Hola! 👋`,
    ``,
    `Empieza ${mes} y con él una nueva oportunidad para lo que dejaste pendiente: tu alemán.`,
    ``,
    `Esta semana estamos abriendo huecos para empezar el lunes con tu plan.`,
    ``,
    `*¿Te guardo uno?* Respóndeme *SÍ* y lo preparamos.`,
    ``,
    `— Stiv, Aprender-Aleman.de`,
  ].join("\n");
}
