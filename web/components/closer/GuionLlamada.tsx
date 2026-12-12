"use client";

/**
 * Guion de la llamada de cierre (Gelfis 2026-12-12). Botón + panel lateral,
 * desde la cola y desde la ficha del lead. El texto es editable por el
 * admin (lib/closer-guion.ts explica el formato) y se guarda en
 * system_config.closer_guion. Los precios salen del catálogo.
 */

import { useEffect, useMemo, useState } from "react";
import { RITMOS_EN_VENTA } from "@/lib/trial-packs";
import { GUION_DEFAULT, GUION_MAX, fillGuion, parseGuion, type GuionLinea } from "@/lib/closer-guion";

type Props = {
  /** Texto vigente del guion (guardado o el original). */
  texto: string;
  /** true → puede editar y guardar (admin). */
  puedeEditar?: boolean;
  leadNombre?: string | null;
  profe?: string | null;
  yo?: string | null;
};

export function GuionLlamada({ texto, puedeEditar, leadNombre, profe, yo }: Props) {
  const [open, setOpen] = useState(false);
  const [actual, setActual] = useState(texto);
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState(texto);
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !editando) setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, editando]);

  const vars = useMemo(() => ({
    nombre: leadNombre?.trim().split(/\s+/)[0] || "[nombre]",
    profe: profe?.trim().split(/\s+/)[0] || "[profe]",
    yo: yo?.trim().split(/\s+/)[0] || "Gelfis",
    precios: RITMOS_EN_VENTA
      .map((r) => `${r.name}: ${r.classesPerMonth} clases privadas al mes, ${r.pricePerMonth} €/mes`)
      .join(" · "),
  }), [leadNombre, profe, yo]);

  const secciones = useMemo(() => parseGuion(actual), [actual]);

  async function guardar(restaurar = false) {
    setGuardando(true); setMsg(null);
    try {
      const res = await fetch("/api/closer/guion", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(restaurar ? { restaurar: true } : { texto: borrador }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setMsg(j.error === "too_long" ? "El guion es demasiado largo." : j.error === "empty" ? "El guion no puede quedar vacío." : "No se pudo guardar. Inténtalo de nuevo.");
        return;
      }
      const nuevo = restaurar ? GUION_DEFAULT : borrador;
      setActual(nuevo); setBorrador(nuevo); setEditando(false);
      setMsg(restaurar ? "Guion original restaurado." : "Guion guardado.");
    } catch {
      setMsg("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setGuardando(false);
    }
  }

  const Linea = ({ l }: { l: GuionLinea }) => (
    <li className={l.t === "di"
      ? "rounded-lg bg-slate-50 px-3 py-2 text-sm leading-relaxed dark:bg-slate-800"
      : "px-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400"}>
      {l.t === "di" ? fillGuion(l.x, vars) : `→ ${fillGuion(l.x, vars)}`}
    </li>
  );

  const btn = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); setMsg(null); }}
        className="inline-flex items-center gap-1.5 rounded-xl border border-brand-300 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-200 dark:hover:bg-brand-500/20"
      >
        📞 Guion de llamada
      </button>

      {open && (
        <div className="fixed inset-0 z-[80] flex justify-end" role="dialog" aria-modal="true" aria-label="Guion de llamada">
          <button type="button" aria-label="Cerrar" onClick={() => { if (!editando) setOpen(false); }} className="absolute inset-0 bg-black/50" />
          <aside className="relative flex h-full w-full max-w-xl flex-col bg-white text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-700">
              <div className="min-w-0">
                <h2 className="text-base font-bold">{editando ? "Editar guion" : "Guion de llamada"}</h2>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {editando ? "Lo que guardes lo verás en todos tus leads." : leadNombre ? `Para ${vars.nombre}` : "Llamada de cierre después de la clase de prueba"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {editando ? (
                  <>
                    <button type="button" className={btn} disabled={guardando} onClick={() => { setEditando(false); setBorrador(actual); setMsg(null); }}>Cancelar</button>
                    <button type="button" disabled={guardando} onClick={() => guardar(false)}
                      className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
                      {guardando ? "Guardando…" : "Guardar"}
                    </button>
                  </>
                ) : (
                  <>
                    {puedeEditar && <button type="button" className={btn} onClick={() => { setBorrador(actual); setEditando(true); setMsg(null); }}>✏️ Editar</button>}
                    <button type="button" className={btn} onClick={() => setOpen(false)}>Cerrar</button>
                  </>
                )}
              </div>
            </header>

            {msg && <p role="status" className="border-b border-slate-200 bg-slate-50 px-5 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">{msg}</p>}

            {editando ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <p><strong># Título</strong> abre una sección · <strong>## Objeción</strong> crea un bloque desplegable · <strong>- texto</strong> es una indicación para ti · cualquier otra línea es una frase para decir.</p>
                  <p className="mt-1">Se rellenan solos: <strong>[nombre]</strong>, <strong>[profe]</strong>, <strong>[yo]</strong> y <strong>{"{precios}"}</strong>.</p>
                </div>
                <textarea
                  value={borrador}
                  onChange={(e) => setBorrador(e.target.value)}
                  maxLength={GUION_MAX}
                  spellCheck
                  aria-label="Texto del guion"
                  className="min-h-0 flex-1 resize-none rounded-lg border border-slate-300 bg-white p-3 font-mono text-[13px] leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-400 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>{borrador.length.toLocaleString("es-ES")} / {GUION_MAX.toLocaleString("es-ES")} caracteres</span>
                  <button type="button" disabled={guardando} className="underline hover:text-slate-700 disabled:opacity-50 dark:hover:text-slate-200"
                    onClick={() => { if (window.confirm("¿Volver al guion original? Se pierde tu versión editada.")) void guardar(true); }}>
                    Restaurar el original
                  </button>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
                {secciones.map((s, i) => (
                  <section key={`${s.titulo}-${i}`}>
                    {s.titulo && <h3 className="text-sm font-semibold">{fillGuion(s.titulo, vars)}</h3>}
                    {s.lineas.length > 0 && (
                      <ul className="mt-2 space-y-1.5">{s.lineas.map((l, j) => <Linea key={j} l={l} />)}</ul>
                    )}
                    {s.objeciones.length > 0 && (
                      <div className="mt-2 space-y-2">
                        {s.objeciones.map((o, j) => (
                          <details key={`${o.titulo}-${j}`} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">
                            <summary className="cursor-pointer text-sm font-medium">{fillGuion(o.titulo, vars)}</summary>
                            <ul className="mt-2 space-y-1.5">{o.lineas.map((l, k) => <Linea key={k} l={l} />)}</ul>
                          </details>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
