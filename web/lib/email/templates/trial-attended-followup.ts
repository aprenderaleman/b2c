import { bigButton, escapeHtml, h2, p, renderEnvelope, type RenderedEmail } from "./base";
import { PLAN_CLUB, PLAN_CLUB_LINES, PLAN_CLUB_NOTA } from "../../plan-club";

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
  /** Presente → enlace pedido por un closer (Gelfis 2026-12-09): sale
   *  desde la academia con el detalle del plan. "" = sin nombre. */
  closerName?: string;
  /** Detalle del plan (closer), una línea por dato con su emoji. */
  planLines?: string[];
  /** Plan Club (145 €/mes): copy propio, sin profe, sin bono ni garantía. */
  planClub?: boolean;
  /** true → no mencionar el Club de conversación (Pack Kids). */
  sinClub?: boolean;
};

/** Número de WhatsApp de la academia (V6). Gelfis 2026-12-03: nunca el
 *  móvil personal de Gelfis en comunicaciones a leads. */
const ACADEMY_WA = "4915123828954";
const ACADEMY_WA_URL = `https://wa.me/${ACADEMY_WA}`;

export function renderTrialAttendedFollowup(v: TrialAttendedFollowupVars): RenderedEmail {
  if (v.planClub) return renderESPlanClub(v);
  if (v.language === "de") return renderDE(v);
  if (v.closerName !== undefined) return renderESCloser(v);
  return v.packName ? renderESInscripcion(v) : renderES(v);
}

/** Club de conversación en todos los planes (Gelfis 2026-12-12). */
const CLUB_LINE = "Todos los sábados tienes el Club de conversación: una clase grupal incluida en tu plan.";
const CLUB_BULLET_HTML = "<strong>Club de conversación</strong>: una clase grupal cada sábado, incluida en tu plan";
const CLUB_BULLET_TEXT = "Club de conversación: una clase grupal cada sábado, incluida en tu plan";

/** Enlace del Plan Club (145 €/mes): sin profe, sin bono y sin garantía. */
function renderESPlanClub(v: TrialAttendedFollowupVars): RenderedEmail {
  const name = escapeHtml(v.leadName);
  const closer = (v.closerName ?? "").trim();
  const subject = `Tu enlace de inscripción al ${PLAN_CLUB.name} — Aprender-Aleman.de`;
  const ayuda = closer ? `¿Alguna duda? Responde a este correo o escríbenos por WhatsApp y ${escapeHtml(closer)} te ayuda.` : `¿Alguna duda? Responde a este correo o escríbenos por WhatsApp.`;
  const body = `
    ${h2(`¡Hola ${name}! 👋`)}
    ${p(`Aquí tienes tu enlace de inscripción al <strong>${PLAN_CLUB.name}</strong>, con pago seguro a través de Stripe 🔒`)}
    <div style="margin:0 0 18px 0;padding:14px 16px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc;">
      <p style="margin:0 0 8px 0;font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b;">Tu plan</p>
      ${PLAN_CLUB_LINES.map(l => `<p style="margin:0 0 6px 0;font-size:15px;color:#0f172a;line-height:1.45;">${escapeHtml(l)}</p>`).join("")}
    </div>
    ${bigButton(v.ctaUrl, "INSCRIBIRME DE FORMA SEGURA", "confirm")}
    ${p(`Después del pago recibes por correo tus accesos y confirmas tu asistencia al Club desde la plataforma.`)}
    ${p(`<em style="color:#64748b;font-size:13px;">${escapeHtml(PLAN_CLUB_NOTA)}</em>`)}
    <p style="margin:0 0 14px 0;font-size:14px;color:#64748b;">
      ${ayuda}
      <a href="${ACADEMY_WA_URL}" style="display:inline-block;background:#25D366;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:600;vertical-align:middle;line-height:1.2;">💬 WhatsApp</a>
    </p>
    ${p(`¡Nos vemos dentro!<br><em style="color:#64748b;">— Stiv · Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `¡Hola ${v.leadName}! 👋`, ``,
    `Aquí tienes tu enlace de inscripción al ${PLAN_CLUB.name}, con pago seguro a través de Stripe 🔒`, ``,
    `TU PLAN`, ...PLAN_CLUB_LINES, ``,
    `Inscríbete aquí: ${v.ctaUrl}`, ``,
    `Después del pago recibes por correo tus accesos y confirmas tu asistencia al Club desde la plataforma.`, ``,
    PLAN_CLUB_NOTA, ``,
    `¿Alguna duda? Escríbenos por WhatsApp: ${ACADEMY_WA_URL}`, ``,
    `¡Nos vemos dentro!`,
    `— Stiv · Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Recibes este correo porque pediste tu enlace de inscripción a Aprender-Aleman.de."),
    text,
  };
}

/** Enlace pedido por un closer — copy de Gelfis 2026-12-09. */
function renderESCloser(v: TrialAttendedFollowupVars): RenderedEmail {
  const name = escapeHtml(v.leadName);
  const closer = (v.closerName ?? "").trim();
  const fin = v.bonoFin ? escapeHtml(v.bonoFin) : null;
  const plan = (v.planLines?.length ? v.planLines : (v.packName ? [`📚 ${v.packName}`] : []));
  const subject = `Tu enlace oficial de inscripción — Aprender-Aleman.de`;
  const li = (s: string) => `<li style="margin:0 0 6px 0;">${s}</li>`;
  const ol = (items: string[]) => `<ol style="margin:0 0 16px 0;padding-left:20px;color:#334155;font-size:15px;line-height:1.5;">${items.map(li).join("")}</ol>`;
  const h3 = (s: string) => `<p style="margin:18px 0 8px 0;font-size:16px;font-weight:700;color:#0f172a;">${s}</p>`;
  const planBox = plan.length
    ? `<div style="margin:0 0 18px 0;padding:14px 16px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc;">
        <p style="margin:0 0 8px 0;font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b;">Tu plan</p>
        ${plan.map(l => `<p style="margin:0 0 6px 0;font-size:15px;color:#0f172a;line-height:1.45;">${escapeHtml(l)}</p>`).join("")}
      </div>`
    : "";
  const ayuda = closer ? `¿Alguna duda? Responde a este correo o escríbenos por WhatsApp y ${escapeHtml(closer)} te ayuda.` : `¿Alguna duda? Responde a este correo o escríbenos por WhatsApp y te ayudamos.`;
  const body = `
    ${h2(`¡Hola ${name}! 👋`)}
    ${p(`¡Nos alegra mucho acompañarte en tu proceso de aprender alemán!`)}
    ${p(`Aquí tienes tu enlace oficial de inscripción, con pago seguro a través de Stripe 🔒`)}
    ${planBox}
    ${bigButton(v.ctaUrl, "INSCRIBIRME DE FORMA SEGURA", "confirm")}
    ${fin ? `${h3("🎁 Tu Bono de Acción Rápida")}${p(`Si te inscribes antes del <strong>${fin}</strong> (hora de Berlín), te llevas una clase extra de conversación gratis, todas tus clases grabadas y la Serie de la academia.`)}` : ""}
    ${h3("Qué pasa después del pago")}
    ${ol([
      "Recibes al momento un correo con tus accesos a la plataforma.",
      "Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.",
      "Desde el primer día tienes SCHULE (tus lecciones y ejercicios) y HANS, tu asistente de alemán 24/7.",
      ...(v.sinClub ? [] : [CLUB_LINE]),
    ])}
    <p style="margin:0 0 14px 0;font-size:14px;color:#64748b;">
      ${ayuda}
      <a href="${ACADEMY_WA_URL}" style="display:inline-block;background:#25D366;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:600;vertical-align:middle;line-height:1.2;">💬 WhatsApp</a>
    </p>
    ${p(`¡Nos vemos dentro!<br><em style="color:#64748b;">— Stiv · Aprender-Aleman.de</em>`)}
  `;
  const text = [
    `¡Hola ${v.leadName}! 👋`,
    `¡Nos alegra mucho acompañarte en tu proceso de aprender alemán!`, ``,
    `Aquí tienes tu enlace oficial de inscripción, con pago seguro a través de Stripe 🔒`, ``,
    ...(plan.length ? [`TU PLAN`, ...plan, ``] : []),
    `Inscríbete aquí: ${v.ctaUrl}`, ``,
    ...(v.bonoFin ? [`🎁 Si te inscribes antes del ${v.bonoFin} (hora de Berlín), te llevas una clase extra de conversación gratis, todas tus clases grabadas y la Serie de la academia.`, ``] : []),
    `Qué pasa después del pago`,
    `1. Recibes al momento un correo con tus accesos a la plataforma.`,
    `2. Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.`,
    `3. Desde el primer día tienes SCHULE (tus lecciones y ejercicios) y HANS, tu asistente de alemán 24/7.`,
    ...(v.sinClub ? [] : [`4. ${CLUB_LINE}`]), ``,
    `${closer ? `¿Alguna duda? Responde a este correo o escríbenos por WhatsApp (${ACADEMY_WA_URL}) y ${closer} te ayuda.` : `¿Alguna duda? Escríbenos por WhatsApp: ${ACADEMY_WA_URL}`}`, ``,
    `¡Nos vemos dentro!`,
    `— Stiv · Aprender-Aleman.de`,
  ].join("\n");
  return {
    subject,
    html: renderEnvelope(body, "Recibes este correo porque pediste tu enlace de inscripción a Aprender-Aleman.de."),
    text,
  };
}

/** Copy aprobado por Gelfis 2026-12-03 para "Enviar enlace de inscripción". */
function renderESInscripcion(v: TrialAttendedFollowupVars): RenderedEmail {
  const name = escapeHtml(v.leadName);
  const plan = escapeHtml(v.packName ?? "");
  const fin = v.bonoFin ? escapeHtml(v.bonoFin) : null;
  const subject = v.bonoFin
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
    ${p(`Gracias por tu clase de prueba. Como hablamos, aquí tienes el enlace para inscribirte en tu plan:`)}
    ${bigButton(v.ctaUrl, `INSCRIBIRME EN MI PLAN · ${v.packName}`, "confirm")}
    ${fin ? `${h3("🎁 Tu Bono de Acción Rápida")}${p(`Inscríbete antes del <strong>${fin}</strong> (hora de Berlín) y te llevas además:`)}${ul(bonoItems)}` : ""}
    ${h3("Qué pasa después del pago")}
    ${ol([
      "Recibes al momento un correo con tus accesos a la plataforma.",
      "Tu profe te escribe por el chat de la plataforma para fijar tu primera clase.",
      `Desde el primer día tienes:${ul([
        "<strong>SCHULE</strong>: tus lecciones y ejercicios del curso",
        "<strong>HANS</strong>: tu asistente de alemán, disponible 24/7",
        "Chat directo con tu profe y con el equipo de la academia",
        ...(v.sinClub ? [] : [CLUB_BULLET_HTML]),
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
    `Gracias por tu clase de prueba. Como hablamos, aquí tienes el enlace para inscribirte en tu plan ${plan ? v.packName : ""}:`,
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
    `   • Chat directo con tu profe y con el equipo de la academia`,
    ...(v.sinClub ? [] : [`   • ${CLUB_BULLET_TEXT}`]), ``,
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
        ...(v.sinClub ? [] : [CLUB_BULLET_HTML]),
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
    `   • Chat directo con tu profe y con el equipo de la academia`,
    ...(v.sinClub ? [] : [`   • ${CLUB_BULLET_TEXT}`]), ``,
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
