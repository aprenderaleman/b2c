import { bigButton, escapeHtml, h2, p, renderEnvelope, type RenderedEmail } from "./base";

/**
 * Rescate de un lead que NO asistió a su clase de prueba, enviado cuando
 * el closer pulsa "Enviar enlace Clase de prueba" (Gelfis 2026-12-02).
 * Sustituye en ese flujo al email de "clase cancelada", que no encaja con
 * un no-show. Firmado por el closer.
 */
export type TrialRescueVars = {
  leadName:      string;
  closerName:    string;
  meta:          string;
  rescheduleUrl: string;
};

export function renderTrialRescue(v: TrialRescueVars): RenderedEmail {
  const subject = `${v.leadName}, te guardamos tu clase de prueba`;
  const body = `
    ${h2(`¡Hola, ${escapeHtml(v.leadName)}! 👋`)}
    ${p(`Soy ${escapeHtml(v.closerName)}, de Aprender-Aleman.de. Gracias por la breve conversación de hace un rato.`)}
    ${p(`Para agendar tu nueva <strong>clase de prueba</strong>, elige el día y la hora que mejor te vengan (te lleva un minuto):`)}
    ${bigButton(v.rescheduleUrl, "📅 ELEGIR NUEVA FECHA", "reschedule")}
    ${p(`La clase de prueba es gratis: 40 minutos en vivo con tu profe, y sales sabiendo tu nivel real y el plan para cumplir tus objetivos con el alemán.`)}
    ${p(`Si tienes cualquier duda, responde a este correo. 😊`)}
    ${p(`<em style="color:#64748b;">— ${escapeHtml(v.closerName)}, Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `¡Hola, ${v.leadName}! 👋`, ``,
    `Soy ${v.closerName}, de Aprender-Aleman.de. Gracias por la breve conversación de hace un rato.`, ``,
    `Para agendar tu nueva clase de prueba, elige el día y la hora que mejor te vengan (te lleva un minuto):`,
    `👉 ${v.rescheduleUrl}`, ``,
    `La clase de prueba es gratis: 40 minutos en vivo con tu profe, y sales sabiendo tu nivel real y el plan para cumplir tus objetivos con el alemán.`, ``,
    `Si tienes cualquier duda, responde a este correo. 😊`, ``,
    `— ${v.closerName}, Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Recibes este correo porque tenías una clase de prueba agendada con nosotros."),
    text,
  };
}
