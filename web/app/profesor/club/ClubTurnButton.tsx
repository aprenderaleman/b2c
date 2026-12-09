"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function ClubTurnButton({ sesionId, action, label }: {
  sesionId: string;
  action: "claim" | "release";
  label: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Soltar un sábado exige explicar por qué (queda guardado en la ficha del profe).
  const [asking, setAsking] = useState(false);
  const [motivo, setMotivo] = useState("");
  const motivoOk = motivo.trim().length >= 10;

  const run = () => {
    if (action === "release" && !asking) { setAsking(true); return; }
    if (action === "release" && !motivoOk) { setError("Cuéntanos brevemente por qué no puedes dar la clase."); return; }
    setError(null);
    start(async () => {
      const res = await fetch("/api/teacher/club", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sesionId, action, ...(action === "release" ? { motivo: motivo.trim() } : {}) }),
      }).catch(() => null);
      if (!res?.ok) {
        const j = res ? ((await res.json().catch(() => null)) as { message?: string } | null) : null;
        setError(j?.message ?? "No se pudo completar. Intenta de nuevo.");
      }
      // Siempre refrescar: si otro profe lo tomó, la fila debe mostrarlo.
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      {asking && (
        <div className="w-64 max-w-full text-left">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            ¿Por qué no puedes dar la clase?
            <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={3} maxLength={1000} autoFocus
                      className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100" />
          </label>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Tu respuesta le llega a la academia y queda en tu perfil.</p>
          <div className="mt-2 flex justify-end gap-3">
            <button type="button" onClick={() => { setAsking(false); setError(null); }} disabled={pending}
                    className="text-xs text-slate-500 dark:text-slate-400 hover:underline">Cancelar</button>
            <button type="button" onClick={run} disabled={pending || !motivoOk}
                    className="rounded-full bg-red-600 hover:bg-red-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
              {pending ? "Guardando…" : "Soltar este sábado"}
            </button>
          </div>
        </div>
      )}
      {!asking && <button type="button" onClick={run} disabled={pending}
              className={action === "claim"
                ? "rounded-full bg-brand-600 hover:bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                : "text-xs text-slate-500 dark:text-slate-400 hover:underline disabled:opacity-50"}>
        {pending ? "Guardando…" : label}
      </button>}
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300 text-right max-w-[16rem]">{error}</p>}
    </div>
  );
}
