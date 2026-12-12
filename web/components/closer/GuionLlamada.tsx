"use client";

/**
 * Guion de la llamada de cierre (Gelfis 2026-12-12). Versión 1: la escribe
 * Gelfis mientras hace de closer; cuando esté probada se abre a los demás
 * closers. Botón + panel lateral, desde la cola y desde la ficha del lead.
 * Los precios salen del catálogo (lib/trial-packs.ts), no se escriben aquí.
 */

import { useEffect, useState } from "react";
import { RITMOS_EN_VENTA } from "@/lib/trial-packs";

type Props = {
  /** Nombre de pila del lead, si se abre desde su ficha. */
  leadNombre?: string | null;
  /** Profe que dio la clase de prueba. */
  profe?: string | null;
  /** Nombre de pila de quien llama. */
  yo?: string | null;
  className?: string;
};

type Bloque = { titulo: string; meta?: string; lineas: Array<{ t: "di" | "haz"; x: string }> };

export function GuionLlamada({ leadNombre, profe, yo, className }: Props) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const N = leadNombre?.trim().split(/\s+/)[0] || "[nombre]";
  const P = profe?.trim().split(/\s+/)[0] || "[profe]";
  const YO = yo?.trim().split(/\s+/)[0] || "Gelfis";
  const precio = (id: string) => RITMOS_EN_VENTA.find((r) => r.id === id);
  const via = precio("viajero"), est = precio("estandar"), int = precio("intensivo");
  const linea = (r: typeof via) => (r ? `${r.name}: ${r.classesPerMonth} clases privadas al mes, ${r.pricePerMonth} €/mes` : "");

  const bloques: Bloque[] = [
    {
      titulo: "0 · Antes de marcar", meta: "30 segundos",
      lineas: [
        { t: "haz", x: "Lee la nota del profe: meta, fecha límite y nivel." },
        { t: "haz", x: "Mira qué plan le enviaron y si el bono de 48 h sigue vivo." },
        { t: "haz", x: "Decide UN plan para ofrecer antes de llamar." },
      ],
    },
    {
      titulo: "1 · Apertura", meta: "20 segundos",
      lineas: [
        { t: "di", x: `Hola ${N}, soy ${YO}, de Aprender-Aleman.de. Te llamo por tu clase de prueba con ${P}. ¿Tienes cinco minutos?` },
        { t: "di", x: "Si no puede: «Perfecto. ¿Te llamo hoy a las 7 o a las 8?» No cuelgues sin hora." },
      ],
    },
    {
      titulo: "2 · Diagnóstico", meta: "habla el lead, tú preguntas",
      lineas: [
        { t: "di", x: `¿Qué tal te sentiste en la clase con ${P}?` },
        { t: "di", x: "¿Para qué necesitas el alemán exactamente?" },
        { t: "di", x: "¿Para cuándo lo necesitas? ¿Hay una fecha: examen, trabajo, trámite?" },
        { t: "di", x: "¿Qué has probado hasta ahora y por qué no te funcionó?" },
        { t: "di", x: "Si en seis meses sigues con el mismo nivel, ¿qué pasa?" },
        { t: "haz", x: "Anota sus palabras exactas. Las vas a repetir en el paso 3." },
      ],
    },
    {
      titulo: "3 · Resumen y permiso",
      lineas: [
        { t: "di", x: "Entonces necesitas llegar a [nivel] antes de [fecha] para [motivo]. ¿Es así?" },
        { t: "di", x: "¿Te cuento cómo lo haríamos contigo?" },
        { t: "haz", x: "Espera el sí. Sin ese sí, no presentes nada." },
      ],
    },
    {
      titulo: "4 · Un solo plan", meta: "no leas el catálogo",
      lineas: [
        { t: "di", x: `Sigues con ${P}, clases privadas uno a uno, y te lo explica en español.` },
        { t: "di", x: "Con [X] clases por semana llegas a [nivel] en [meses] meses, antes de tu fecha." },
        { t: "di", x: "Además, todos los sábados tienes el Club de conversación para soltarte a hablar con otros estudiantes. Está incluido." },
        { t: "di", x: "Entre clases practicas con SCHULE y con Hans, tu asistente de alemán, a cualquier hora." },
        { t: "di", x: "Y va con Garantía de Nivel por escrito: si asistes y haces tus ejercicios y no alcanzas tu nivel, seguimos contigo gratis hasta que lo logres." },
        { t: "haz", x: [linea(via), linea(est), linea(int)].filter(Boolean).join(" · ") },
        { t: "haz", x: "Clases del Club incluidas: 16 hasta A2 · 24 en B1, B2 o C1 · 48 en Fluidez Total." },
      ],
    },
    {
      titulo: "5 · Precio y silencio",
      lineas: [
        { t: "di", x: "Son [precio] € al mes. Sin permanencia: al terminar tu plan la suscripción se cierra sola." },
        { t: "haz", x: "Cállate. El primero que habla después del precio, pierde. Cuenta hasta diez." },
      ],
    },
    {
      titulo: "6 · Bono de 48 horas", meta: "solo si sigue vivo",
      lineas: [
        { t: "di", x: "Si te inscribes antes del [día y hora], te llevas el Bono de Acción Rápida: una clase extra de conversación, todas tus clases grabadas y la Serie de la academia." },
        { t: "haz", x: "Si el bono ya venció, no lo menciones ni lo extiendas." },
      ],
    },
    {
      titulo: "7 · Cierre",
      lineas: [
        { t: "di", x: "¿Empezamos esta semana?" },
        { t: "di", x: "Te envío el enlace ahora mismo y me quedo contigo mientras lo abres, por si tienes alguna duda." },
        { t: "haz", x: "Envía el enlace CON el lead al teléfono. No después de colgar." },
      ],
    },
  ];

  const objeciones: Array<{ o: string; r: string[] }> = [
    { o: "«Es caro» / «no me alcanza»", r: [
      "«Te entiendo. ¿Es el total o la cuota de cada mes?»",
      "Si es la cuota: baja un ritmo (de Estándar a Viajero). Mismo profe, misma garantía, llega un poco después.",
      "Si son dos o tres personas: Dúo o Trío.",
      "Solo si todo lo anterior es un no: Plan Club (145 €/mes, sin clases privadas ni garantía).",
      "Nunca descuentos. El precio no se toca.",
    ] },
    { o: "«Lo tengo que pensar»", r: [
      "«Claro. ¿Qué es lo que te falta por tener claro: el horario, el precio o si te va a funcionar?»",
      "Resuelve esa duda concreta y vuelve al cierre.",
      "Si insiste: «¿Te llamo mañana a las 6 o a las 7?» Agenda la fecha antes de colgar.",
    ] },
    { o: "«Lo tengo que hablar con mi pareja»", r: [
      "«Tiene sentido. ¿Qué crees que te va a preguntar?»",
      "«¿Hacemos una llamada corta los tres, hoy o mañana?»",
    ] },
    { o: "«No tengo tiempo»", r: [
      "«¿Cuántas horas a la semana sí tienes? Con una o dos clases ya avanzas.»",
      "Las clases se agendan cuando puede, también de noche y fines de semana. Ofrece el Viajero.",
    ] },
    { o: "«Voy a hacer el curso de integración / otra academia»", r: [
      "«¿Cuántas personas hay en ese grupo? ¿Cuánto hablas tú en cada clase?»",
      "Aquí habla toda la clase, con un profe que le explica en español. Los dos se pueden combinar.",
    ] },
    { o: "«Empiezo en enero»", r: [
      "«Perfecto. Dejamos tu cupo y tu profe reservados hoy y tu primera clase es en enero.»",
      "Si el bono sigue vivo, recuérdale que vence antes.",
    ] },
  ];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? "inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-200 dark:hover:bg-brand-500/20"}
      >
        📞 Guion de llamada
      </button>

      {open && (
        <div className="fixed inset-0 z-[80] flex justify-end" role="dialog" aria-modal="true" aria-label="Guion de llamada">
          <button type="button" aria-label="Cerrar" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/50" />
          <aside className="relative h-full w-full max-w-xl overflow-y-auto bg-white text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
            <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-700 dark:bg-slate-900">
              <div>
                <h2 className="text-base font-bold">Guion de llamada</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Versión 1 · {leadNombre ? `para ${N}` : "llamada de cierre después de la clase de prueba"}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800">
                Cerrar
              </button>
            </header>

            <div className="space-y-5 px-5 py-4">
              {bloques.map((b) => (
                <section key={b.titulo}>
                  <h3 className="flex items-baseline gap-2 text-sm font-semibold">
                    {b.titulo}
                    {b.meta && <span className="text-xs font-normal text-slate-500 dark:text-slate-400">{b.meta}</span>}
                  </h3>
                  <ul className="mt-2 space-y-1.5">
                    {b.lineas.map((l, i) => (
                      <li
                        key={i}
                        className={l.t === "di"
                          ? "rounded-lg bg-slate-50 px-3 py-2 text-sm leading-relaxed dark:bg-slate-800"
                          : "px-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400"}
                      >
                        {l.t === "di" ? l.x : `→ ${l.x}`}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}

              <section>
                <h3 className="text-sm font-semibold">8 · Objeciones</h3>
                <div className="mt-2 space-y-2">
                  {objeciones.map((ob) => (
                    <details key={ob.o} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
                      <summary className="cursor-pointer text-sm font-medium">{ob.o}</summary>
                      <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                        {ob.r.map((x, i) => <li key={i}>{x}</li>)}
                      </ul>
                    </details>
                  ))}
                </div>
              </section>

              <section className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
                <h3 className="font-semibold">9 · Antes de colgar</h3>
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  <li>Siguiente paso con fecha y hora: pago, segunda llamada o un «no» con su motivo.</li>
                  <li>Registra la llamada ahora, con la objeción en sus palabras.</li>
                  <li>Si no contestó: un WhatsApp corto y nueva llamada en tu próximo bloque.</li>
                </ul>
              </section>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
