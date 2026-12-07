import { bigButton, escapeHtml, p, renderEnvelope, type RenderedEmail } from "./base";

/**
 * Reactivación única 48 h después de la clase de prueba + enlace, si el
 * lead no se inscribió. Copy aprobado por Gelfis 2026-12-07 (versión A,
 * "Hace dos días"). Se envía junto al WhatsApp desde el cron
 * /api/cron/post-trial-48h.
 */
export type Reactivacion48hVars = {
  leadName: string;
  ctaUrl: string;
};

const ACADEMY_WA_URL = "https://wa.me/4915123828954";

export function renderReactivacion48h(v: Reactivacion48hVars): RenderedEmail {
  const name = escapeHtml(v.leadName);
  const subject = `${v.leadName}, un día más sin hablar alemán`;
  const body = `
    ${p(`Hola ${name}:`)}
    ${p(`Hace dos días hiciste tu clase de prueba. Cada día que pasa sin practicar, cuesta un poco más retomarlo.`)}
    ${p(`Los hispanos a los que mejor les va en Alemania y Suiza, con mejores trabajos, mejor sueldo y plena independencia, tienen algo en común: <strong>hablan alemán</strong>. No nacieron sabiendo. Un día decidieron empezar y no pararon.`)}
    ${p(`Tú ya diste el primer paso. Ahora te toca el segundo:`)}
    ${bigButton(v.ctaUrl, "QUIERO RETOMAR MI ALEMÁN", "confirm")}
    ${p(`Al inscribirte recibes tus accesos al momento y tu profe te escribe para fijar tu primera clase. Desde el primer día tienes <strong>SCHULE</strong> con tus lecciones y ejercicios, y <strong>HANS</strong>, tu asistente de alemán 24/7.`)}
    ${p(`<strong>Cada semana cuenta.</strong>`)}
    <p style="margin:0 0 14px 0;font-size:14px;color:#64748b;">
      ¿Dudas? Escríbenos
      <a href="${ACADEMY_WA_URL}" style="display:inline-block;background:#25D366;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:600;vertical-align:middle;line-height:1.2;">💬 WhatsApp</a>
    </p>
    ${p(`<em style="color:#64748b;">— Stiv · Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `Hola ${v.leadName}:`, ``,
    `Hace dos días hiciste tu clase de prueba. Cada día que pasa sin practicar, cuesta un poco más retomarlo.`, ``,
    `Los hispanos a los que mejor les va en Alemania y Suiza, con mejores trabajos, mejor sueldo y plena independencia, tienen algo en común: hablan alemán. No nacieron sabiendo. Un día decidieron empezar y no pararon.`, ``,
    `Tú ya diste el primer paso. Ahora te toca el segundo:`,
    `🔗 ${v.ctaUrl}`, ``,
    `Al inscribirte recibes tus accesos al momento y tu profe te escribe para fijar tu primera clase. Desde el primer día tienes SCHULE con tus lecciones y ejercicios, y HANS, tu asistente de alemán 24/7.`, ``,
    `Cada semana cuenta.`, ``,
    `¿Dudas? Escríbenos por WhatsApp: ${ACADEMY_WA_URL}`, ``,
    `— Stiv · Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Recibes este correo porque hiciste una clase de prueba en Aprender-Aleman.de."),
    text,
  };
}

/** WhatsApp versión A (aprobada por Gelfis 2026-12-07). Sin enlace: pide respuesta. */
export function reactivacion48hWhatsapp(firstName: string): string {
  return [
    `¿Qué tal, ${firstName}? Un día más sin hablar alemán 😬`,
    ``,
    `Los hispanos que mejor viven en Alemania y Suiza, los que tienen los mejores trabajos, cobran más y no dependen de nadie para un papeleo, tienen algo en común: *hablan alemán*.`,
    ``,
    `No es talento ni suerte. Es que un día decidieron empezar y no pararon.`,
    ``,
    `Hace dos días diste el primer paso con tu clase de prueba. Cada semana que pasa es una semana más de ventaja para los que sí siguieron.`,
    ``,
    `¿Lo retomamos ya? Respóndeme *SÍ* y hoy mismo te dejo listo tu plan.`,
    ``,
    `(Si ya no te interesa, dímelo y no te escribo más.)`,
    `— Stiv, Aprender-Aleman.de`,
  ].join("\n");
}
