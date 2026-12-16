"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PAUSA_MAX_DIAS, diasPausa, type EstadoPausa, type Pausa } from "@/lib/pausas-rules";

const es = (d: string) => d.split("-").reverse().join("/");

/** Pausas y Garantía de Nivel. Solo en la ficha del admin (Gelfis 2026-12-16). */
export function PausasCard({ studentId, hoy, pausas, estado, dias, limite, sinGarantia, enPausa }: {
  studentId: string; hoy: string; pausas: Pausa[]; estado: EstadoPausa; dias: number;
  limite: string | null; sinGarantia: boolean; enPausa: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [nueva, setNueva] = useState<{ ini: string; fin: string } | null>(null);

  const call = (method: "POST" | "PATCH" | "DELETE", body: unknown, done?: () => void) => {
    setError(null);
    start(async () => {
      const res = await fetch(`/api/admin/students/${studentId}/pausas`, {
        method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      }).catch(() => null);
      if (!res?.ok) { setError((await res?.json().catch(() => null))?.error ?? "No se pudo guardar."); return; }
      done?.();
      router.refresh();
    });
  };

  const abiertaSinRegistro = enPausa && !pausas.some(p => !p.ended_on);
  const [texto, color] =
    sinGarantia ? ["Su plan no incluye Garantía de Nivel.", "text-slate-600 dark:text-slate-300"]
    : estado === "sin_clausula" ? ["Contrato anterior al 17/12/2026: una pausa acordada no le quita la garantía.", "text-slate-600 dark:text-slate-300"]
    : estado === "perdida" ? [`❌ Sin garantía: pausó un mes o más (${dias} días).`, "text-red-700 dark:text-red-400"]
    : estado === "en_pausa" ? [`⏸️ En pausa: ${dias} de ${PAUSA_MAX_DIAS} días. Pierde la garantía el ${limite ? es(limite) : "—"}.`, "text-amber-700 dark:text-amber-400"]
    : ["✅ Ninguna pausa le ha quitado la garantía.", "text-emerald-700 dark:text-emerald-400"];
  const input = "rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-800 dark:text-slate-100";

  return (
    <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">Pausas y garantía</h2>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">Solo visible para el admin</span>
      </div>
      <p className={`mt-2 text-sm font-medium ${color}`}>{texto}</p>
      {abiertaSinRegistro && (
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Está en pausa desde antes de que existiera este registro.</p>
      )}

      {pausas.length > 0 && (
        <ul className="mt-3 space-y-2">
          {pausas.map(p => (
            <li key={p.id} className="flex items-center gap-2 flex-wrap text-xs text-slate-600 dark:text-slate-300">
              <label>Desde <input type="date" className={input} max={p.ended_on ?? hoy} defaultValue={p.started_on} disabled={pending}
                onBlur={e => { if (e.target.value && e.target.value !== p.started_on) call("PATCH", { pausaId: p.id, started_on: e.target.value }); }} /></label>
              {p.ended_on ? (
                <label>hasta <input type="date" className={input} min={p.started_on} max={hoy} defaultValue={p.ended_on} disabled={pending}
                  onBlur={e => { if (e.target.value && e.target.value !== p.ended_on) call("PATCH", { pausaId: p.id, ended_on: e.target.value }); }} /></label>
              ) : <span>hasta hoy</span>}
              <strong>{diasPausa(p, hoy)} días</strong>
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={p.por_academia} disabled={pending}
                  onChange={e => call("PATCH", { pausaId: p.id, por_academia: e.target.checked })} />
                La causó la academia (no cuenta)
              </label>
              <button type="button" disabled={pending} className="text-red-600 dark:text-red-400 hover:underline"
                onClick={() => { if (confirm("¿Borrar esta pausa del registro?")) call("DELETE", { pausaId: p.id }); }}>Borrar</button>
            </li>
          ))}
        </ul>
      )}

      {nueva ? (
        <div className="mt-3 flex items-center gap-2 flex-wrap text-xs text-slate-600 dark:text-slate-300">
          <label>Desde <input type="date" className={input} max={hoy} value={nueva.ini} onChange={e => setNueva({ ...nueva, ini: e.target.value })} /></label>
          <label>hasta <input type="date" className={input} min={nueva.ini} max={hoy} value={nueva.fin} onChange={e => setNueva({ ...nueva, fin: e.target.value })} /></label>
          <button type="button" className="btn-primary text-xs disabled:opacity-50" disabled={pending || !nueva.ini || !nueva.fin}
            onClick={() => call("POST", { started_on: nueva.ini, ended_on: nueva.fin }, () => setNueva(null))}>Guardar</button>
          <button type="button" className="btn-secondary text-xs" onClick={() => setNueva(null)}>Cancelar</button>
        </div>
      ) : (
        <button type="button" className="mt-3 text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline" onClick={() => setNueva({ ini: "", fin: "" })}>
          + Añadir una pausa que no se registró
        </button>
      )}
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
      <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
        Al poner al estudiante en «Pausada» (Editar) la pausa empieza a contar sola, y termina al volver a «Activa».
      </p>
    </section>
  );
}
