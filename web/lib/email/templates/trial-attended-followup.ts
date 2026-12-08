import { bigButton, escapeHtml, h2, p, renderEnvelope, type RenderedEmail } from "./base";

/**
 * Email post-trial cuando el lead asistio.
 *
 * Cubre los dos flows con un único template — el botón CTA cambia:
 *  - flow="general": botón a /inscripciones (catálogo de packs)
 *  - flow="inscription_link": botón directo al Stripe checkout del pack
 *    seleccionado por el profesor
 *
 * Se manda inmediatamente después de marcar "Asistió" o "Enviar enlace
 * de inscripción". El motor lead_chains (chain1_attended / chain2_link_sent)
 * encadena los recordatorios de los días siguientes.
 */
export type TrialAttendedFollowupVars = {
  leadName: string;
  language: "es" | "de";
  ctaUrl:   string;
  /** Solo decide el texto del subject + nombre del pack en el cuerpo
   *  cuando es flow inscription_link. Para general queda undefined. */
  packName?: string;
  /** Fin del Bono de Acción Rápida en texto ("jueves 4 de diciembre a
   *  las 18:30"), o null/undefined si ya venció → sin bloque de bono. */
  bonoFin?: string | null;
  /** Presente → enlace pedido por un closer (Gelfis 2026-12-08): copy que
   *  explica que el enlace es oficial y que sustituye a uno anterior.
   *  "" = closer sin nombre conocido. */
  closerName?: string;
};

/** Número de WhatsApp de la academia (V6). Gelfis 2026-12-03: nunca el
 *  móvil personal de Gelfis en comunicaciones a leads. */
const ACADEMY_WA = "4915123828954";
const ACADEMY_WA_URL = `https://wa.me/${ACADEMY_WA}`;

export function renderTrialAttendedFollowup(v: TrialAttendedFollowupVars): RenderedEmail {
  if (v.language === "de") return renderDE(v);
  if (v.closerName !== undefined) return renderESInscripcion(v);
  return v.packName ? renderESInscripcion(v) : renderES(v);
}

/** Copy aprobado por Gelfis 2026-12-03 para "Enviar enlace de inscripción". */
function renderESInscripcion(v: TrialAttendedFollowupVars): RenderedEmail {
  const name = escapeHtml(v.leadName);
  const plan = escapeHtml(v.packName ?? "");
  const fin = v.bonoFin ? escapeHtml(v.bonoFin) : null;
  const viaCloser = v.closerName !== undefined;
  const closer = viaCloser ? (v.closerName ?? "").trim() : "";
  const introFor = (who: string) => who
    ? `${who}, tu asesor/a de Aprender-Aleman.de, nos pidió enviarte tu enlace de inscripción oficial. Si ya te habíamos enviado otro antes, usa este: es el de tu plan actualizado.`
    : `Te enviamos tu enlace de inscripción oficial de Aprender-Aleman.de. Si ya te habíamos enviado otro antes, usa este: es el de tu plan actualizado.`;
  const intro = viaCloser
    ? introFor(escapeHtml(closer))
    : `Gracias por tu clase de prueba. Como hablamos, aquí tienes el enlace para inscribirte en tu plan:`;
  const introText = introFor(closer);
  const seguro = "🔒 El pago se hace en Stripe, la plataforma de pagos segura que usamos en la academia, a nombre de Aprender-Aleman.de.";
  const subject = viaCloser
    ? `Tu enlace de inscripción oficial — Aprender-Aleman.de`
    : v.bonoFin
    ? `Tu plan de alemán y tu Bono de Acción Rápida (hasta el ${v.bonoFin})`
    : `Tu plan de alemán — ${v.packName}`;
  const li = (s: string) => `<li style="margin:0 0 6px 0;">${s}</li>`;
  const ul = (items: string[]) => `<ul style="margin:0 0 16px 0;padding-left:20px;color:#334155;font-size:15px;line-height:1.5;">${items.map(li).join("")}</ul>`;
  const ol = (items: string[]) => `<ol style="margin:0 0 16px 0;padding-left:20px;color:#334155;font-size:15px;line-height:1.5;">${items.map(li).join("")}</ol>`;
  const h3 = (s: string) => `<p style="margin:18px 0 8px 0;font-size:16px;font-weight:700;color:#0f172a;">${s}</p>`;
  const bonoItems = [
    "Una clase extra de conversación con tu profe, gratis",
    "Todas tus clases grabadas, para repasarlas cuando quieras",
    "La Serie de la academia: 10 capítulos para aprender con historias",
  ];
  const body = `
    ${h2(`¡Hola ${name}! 👋`)}
    ${p(intro)}
    ${bigButton(v.ctaUrl, v.packName ? `INSCRIBIRME EN MI PLAN · ${v.packName}` : "INSCRIBIRME", "confirm")}
    ${viaCloser ? `<p style="margin:0 0 16px 0;font-size:13px;color:#64748b;">${seguro}</p>` : ""}
    ${fin ? `${h3("🎁 Tu Bono de Acción Rápida")}${p(`Inscríbete antes del <strong>${fin}</strong> (hora de Berlín) y te llevas además:`)}${ul(bonoItems)}` : ""}
    ${h3("Qué pasa después del pago")}
    ${ol([
      "Recibes al momento un correo con tus accesos a la plataforma.",
      "Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.",
      `Desde el primer día tienes:${ul([
        "<strong>SCHULE</strong>: tus lecciones y ejercicios del curso",
        "<strong>HANS</strong>: tu asistente de alemán, disponible 24/7",
        "Chat directo con tu profe y con el equipo de la academia",
      ])}`,
    ])}
    <p style="margin:0 0 14px 0;font-size:14px;color:#64748b;">
      ¿Dudas con el plan o el pago? Escríbenos
      <a href="${ACADEMY_WA_URL}" style="display:inline-block;background:#25D366;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:600;vertical-align:middle;line-height:1.2;">💬 WhatsApp</a>
    </p>
    ${p(`¡Nos vemos dentro!<br><em style="color:#64748b;">— Stiv · Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `¡Hola ${v.leadName}! 👋`, ``,
    viaCloser ? introText : `Gracias por tu clase de prueba. Como hablamos, aquí tienes el enlace para inscribirte en tu plan ${plan ? v.packName : ""}:`,
    `🔗 ${v.ctaUrl}`, ``,
    ...(viaCloser ? [seguro, ``] : []),
    ...(v.bonoFin ? [
      `🎁 Tu Bono de Acción Rápida`,
      `Inscríbete antes del ${v.bonoFin} (hora de Berlín) y te llevas además:`,
      ...bonoItems.map(s => `• ${s}`), ``,
    ] : []),
    `Qué pasa después del pago`,
    `1. Recibes al momento un correo con tus accesos a la plataforma.`,
    `2. Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.`,
    `3. Desde el primer día tienes:`,
    `   • SCHULE: tus lecciones y ejercicios del curso`,
    `   • HANS: tu asistente de alemán, disponible 24/7`,
    `   • Chat directo con tu profe y con el equipo de la academia`, ``,
    `¿Dudas con el plan o el pago? Escríbenos por WhatsApp: ${ACADEMY_WA_URL}`, ``,
    `¡Nos vemos dentro!`,
    `— Stiv · Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Recibes este correo porque acabas de tener tu clase de prueba en Aprender-Aleman.de."),
    text,
  };
}

/** Copy aprobado por Gelfis 2026-12-03 para "Asistió" (sin plan elegido). */
function renderES(v: TrialAttendedFollowupVars): RenderedEmail {
  const name = escapeHtml(v.leadName);
  const fin = v.bonoFin ? escapeHtml(v.bonoFin) : null;
  const subject = v.bonoFin
    ? `¡Gracias por tu clase de prueba, ${v.leadName}! Tu bono vence el ${v.bonoFin}`
    : `¡Gracias por tu clase de prueba, ${v.leadName}!`;
  const li = (s: string) => `<li style="margin:0 0 6px 0;">${s}</li>`;
  const ul = (items: string[]) => `<ul style="margin:0 0 16px 0;padding-left:20px;color:#334155;font-size:15px;line-height:1.5;">${items.map(li).join("")}</ul>`;
  const ol = (items: string[]) => `<ol style="margin:0 0 16px 0;padding-left:20px;color:#334155;font-size:15px;line-height:1.5;">${items.map(li).join("")}</ol>`;
  const h3 = (s: string) => `<p style="margin:18px 0 8px 0;font-size:16px;font-weight:700;color:#0f172a;">${s}</p>`;
  const bonoItems = [
    "Una clase extra de conversación con tu profe, gratis",
    "Todas tus clases grabadas, para repasarlas cuando quieras",
    "La Serie de la academia: 10 capítulos para aprender con historias",
  ];
  const intro = "Gracias por tu clase de prueba. Aquí puedes ver los planes, elegir el que mejor te encaja e inscribirte:";
  const body = `
    ${h2(`¡Hola ${name}! 👋`)}
    ${p(intro)}
    ${bigButton(v.ctaUrl, "VER PLANES E INSCRIBIRME", "confirm")}
    ${fin ? `${h3("🎁 Tu Bono de Acción Rápida")}${p(`Inscríbete antes del <strong>${fin}</strong> (hora de Berlín) y te llevas además:`)}${ul(bonoItems)}` : ""}
    ${h3("Qué pasa después del pago")}
    ${ol([
      "Recibes al momento un correo con tus accesos a la plataforma.",
      "Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.",
      `Desde el primer día tienes:${ul([
        "<strong>SCHULE</strong>: tus lecciones y ejercicios del curso",
        "<strong>HANS</strong>: tu asistente de alemán, disponible 24/7",
        "Chat directo con tu profe y con el equipo de la academia",
      ])}`,
    ])}
    <p style="margin:0 0 14px 0;font-size:14px;color:#64748b;">
      ¿Dudas sobre qué plan elegir? Escríbenos
      <a href="${ACADEMY_WA_URL}" style="display:inline-block;background:#25D366;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:600;vertical-align:middle;line-height:1.2;">💬 WhatsApp</a>
    </p>
    ${p(`¡Nos vemos dentro!<br><em style="color:#64748b;">— Stiv · Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `¡Hola ${v.leadName}! 👋`, ``,
    intro,
    `🔗 ${v.ctaUrl}`, ``,
    ...(v.bonoFin ? [
      `🎁 Tu Bono de Acción Rápida`,
      `Inscríbete antes del ${v.bonoFin} (hora de Berlín) y te llevas además:`,
      ...bonoItems.map(s => `• ${s}`), ``,
    ] : []),
    `Qué pasa después del pago`,
    `1. Recibes al momento un correo con tus accesos a la plataforma.`,
    `2. Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.`,
    `3. Desde el primer día tienes:`,
    `   • SCHULE: tus lecciones y ejercicios del curso`,
    `   • HANS: tu asistente de alemán, disponible 24/7`,
    `   • Chat directo con tu profe y con el equipo de la academia`, ``,
    `¿Dudas sobre qué plan elegir? Escríbenos por WhatsApp: ${ACADEMY_WA_URL}`, ``,
    `¡Nos vemos dentro!`,
    `— Stiv · Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Recibes este correo porque acabas de tener tu clase de prueba en Aprender-Aleman.de."),
    text,
  };
}

function renderDE(v: TrialAttendedFollowupVars): RenderedEmail {
  const subject = v.packName
    ? `Dein Plan, um weiterzulernen — ${v.packName}`
    : `Es war mir eine Freude, ${v.leadName}!`;

  const ctaLabel = v.packName
    ? `🚀 JETZT EINSCHREIBEN · ${v.packName}`
    : `🎓 IN DER AKADEMIE EINSCHREIBEN`;

  const intro = v.packName
    ? `Du hast deine Probestunde gerade beendet — und du hast heute richtig stark gezeigt, was du kannst. Hier ist dein direkter Link, um dich für den empfohlenen Plan einzuschreiben:`
    : `Du hast deine Probestunde gerade beendet — und es war eine super Stunde. Du hast gezeigt, dass du Deutsch lernen kannst und willst.`;

  const middle = v.packName
    ? `Mit diesem Plan bekommst du deinen festen Lehrer, Materialien, ein Zertifikat zum Abschluss und die Begleitung der Akademie.`
    : `Wenn du mit uns weitermachen willst, schau dir alle Pläne an und such dir den passenden aus.`;

  const body = `
    ${h2(`Hallo ${escapeHtml(v.leadName)}! 👋`)}
    ${p(intro)}
    ${p(`<strong>${escapeHtml(middle)}</strong>`)}
    ${bigButton(v.ctaUrl, ctaLabel, "confirm")}
    ${p(`<em style="color:#64748b;font-size:13px;">Ein Klick reicht. Bei Fragen einfach auf diese E-Mail antworten.</em>`)}
    ${p(`Bis bald!<br><em style="color:#64748b;">— Stiv · Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `Hallo ${v.leadName}!`, ``,
    intro, ``, middle, ``,
    `🔗 ${v.ctaUrl}`, ``,
    `Bei Fragen einfach antworten.`, ``,
    `— Stiv · Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Du erhältst diese E-Mail, weil du gerade deine Probestunde bei Aprender-Aleman.de hattest."),
    text,
  };
}
