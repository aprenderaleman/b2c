"use client";

/**
 * Mensajes de seguimiento del CLOSER (Gelfis 2026-08-13) — copiables y
 * con envío directo por WhatsApp, en la ficha /closer/leads/[id].
 *
 * Voz de asesor ("tu Sesión de Plan-Alemán", "tu plan"), distinta de la del
 * profe y de Stiv. Se muestra SOLO el set que aplica al estado del
 * lead: sesión pendiente / asistió / no asistió.
 * Cambios de copy: editar aquí.
 */

import { useState } from "react";

type Estado = "asistio" | "no_asistio" | "pendiente";

type Props = {
  leadFirstName: string;
  whatsapp: string | null;
  estado: Estado;
  /** Nombre de pila del closer — firma los mensajes (Gelfis 2026-11-27) */
  closerFirstName?: string;
  /** ISO de la asistencia al trial — calcula el vencimiento del bono */
  trialAttendedAt?: string | null;
};

// Meta del lead (enum lead_goal) → lenguaje natural para los mensajes
export const CLOSER_META_LABEL: Record<string, string> = {
  work:            "conseguir un mejor trabajo",
  visa:            "tus trámites y tu visa",
  studies:         "tus estudios",
  exam:            "tu examen oficial",
  travel:          "tu meta con el alemán",
  already_in_dach: "desenvolverte en tu día a día",
};

type MsgVars = {
  nombre: string;
  /** Nombre de pila del closer */
  closer: string;
  /** "el lunes 14 de diciembre a las 18:00 (hora de Berlín)" — null si el bono ya venció */
  vencimiento: string | null;
};

// Copys revisados por Gelfis el 2026-12-14: cortos, UNA sola pregunta por
// mensaje, sin firma (el closer ya se presenta) y sin suponer nada del
// lead — ni su meta, ni su situación, ni su género. Editar aquí.
function buildMessages(v: MsgVars, estado: Estado) {
  if (estado === "asistio") {
    return [
      {
        id: "a1",
        label: "Primer contacto",
        text: `¡Hola ${v.nombre}! Soy ${v.closer}, de Aprender-Aleman.de 😊 ¿Cómo te fue en tu clase de prueba?`,
      },
      v.vencimiento
        ? {
            id: "a2",
            label: "Bono activo",
            text: `${v.nombre}, tu Bono de Acción Rápida sigue activo hasta ${v.vencimiento}. ¿Quieres que te envíe el enlace para inscribirte?`,
          }
        : {
            id: "a2",
            label: "Retomar",
            text: `${v.nombre}, ¿te quedó alguna duda después de tu clase de prueba?`,
          },
      {
        id: "a3",
        label: "Cierre suave",
        text: `${v.nombre}, no te escribo más por ahora 😊 Cuando quieras empezar, escríbeme por aquí.`,
      },
    ];
  }
  if (estado === "no_asistio") {
    return [
      {
        id: "b1",
        label: "Primer contacto",
        text: `¡Hola ${v.nombre}! Soy ${v.closer}, de Aprender-Aleman.de. Vi que no pudiste conectarte a tu clase de prueba. ¿Quieres que te busque otro horario?`,
      },
      {
        id: "b2",
        label: "Segundo intento",
        text: `${v.nombre}, tu clase de prueba sigue disponible. ¿Qué día te viene mejor?`,
      },
      {
        id: "b3",
        label: "Cierre suave",
        text: `${v.nombre}, no te escribo más por ahora 😊 Si más adelante quieres tu clase de prueba, escríbeme por aquí.`,
      },
    ];
  }
  return [];
}

/** Set "No contesta": siempre visible bajo el set del estado. */
function buildNoContestaMessages(v: MsgVars) {
  return [
    {
      id: "n1",
      label: "Tras la llamada perdida",
      text: `¡Hola ${v.nombre}! Soy ${v.closer}, de Aprender-Aleman.de. Te acabo de llamar. ¿A qué hora te puedo llamar?`,
    },
    {
      id: "n2",
      label: "Segundo intento",
      text: `${v.nombre}, te intenté llamar de nuevo 📞 ¿Prefieres que lo hablemos por aquí?`,
    },
  ];
}

const TITLE: Record<Estado, string> = {
  asistio:    "Mensajes de seguimiento (asistió)",
  no_asistio: "Mensajes de rescate (no asistió)",
  pendiente:  "",
};

const BONO_MS = 48 * 3_600_000;

export function CloserFollowupMessages({ leadFirstName, whatsapp, estado, closerFirstName, trialAttendedAt }: Props) {
  const [copied, setCopied] = useState<string | null>(null);
  const waDigits = whatsapp?.replace(/\D/g, "") ?? "";

  // Vencimiento del bono (asistencia + 48h): solo si sigue vivo.
  const bonoFin = trialAttendedAt ? new Date(trialAttendedAt).getTime() + BONO_MS : null;
  const vencimiento = bonoFin && bonoFin > Date.now()
    ? `el ${new Date(bonoFin).toLocaleDateString("es-ES", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" })} a las ${new Date(bonoFin).toLocaleTimeString("es-ES", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" })} (hora de Berlín)`
    : null;

  const closer = (closerFirstName ?? "").trim().split(/\s+/)[0] || "tu asesor";
  const vars: MsgVars = { nombre: leadFirstName || "", closer, vencimiento };

  // Lead con clase aún pendiente: no hay seguimiento que enviar.
  if (estado === "pendiente") return null;

  const messages = buildMessages(vars, estado);
  const noContesta = buildNoContestaMessages(vars);

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
    } catch {
      // El texto queda visible para copiar a mano
    }
  };

  return (
    <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
        {TITLE[estado]}
      </h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Copia o envía por WhatsApp. Adáptalo al lead si hace falta.
      </p>

      <div className="mt-3 space-y-3">
        {[...messages, ...noContesta].map((m, i) => (
          <div key={m.id}>
            {noContesta.length > 0 && i === messages.length && (
              <p className="mb-2 mt-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                📵 Si no contesta la llamada
              </p>
            )}
            <MsgCard m={m} copied={copied} copy={copy} waDigits={waDigits} />
          </div>
        ))}
      </div>
    </section>
  );
}

function MsgCard({ m, copied, copy, waDigits }: {
  m: { id: string; label: string; text: string };
  copied: string | null;
  copy: (id: string, text: string) => void;
  waDigits: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-3">
      <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {m.label}
      </p>
      <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
        {m.text}
      </p>
      <div className="mt-2.5 flex gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => copy(m.id, m.text)}
          className={`text-xs font-semibold rounded-full border px-3 py-1.5 transition-colors ${
            copied === m.id
              ? "border-emerald-300 bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
              : "border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          }`}
        >
          {copied === m.id ? "✓ Copiado" : "📋 Copiar"}
        </button>
        {waDigits && (
          <a
            href={`https://wa.me/${waDigits}?text=${encodeURIComponent(m.text)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-semibold rounded-full bg-emerald-500 hover:bg-emerald-600 text-white px-3 py-1.5 transition-colors"
          >
            💬 Enviar por WhatsApp
          </a>
        )}
      </div>
    </div>
  );
}
