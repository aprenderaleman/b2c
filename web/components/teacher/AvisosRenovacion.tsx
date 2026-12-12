"use client";

import { useState } from "react";

const PLANES_URL = "https://www.aprender-aleman.de/";

/**
 * Aviso pequeño para el profe: a este estudiante le quedan 10 clases o
 * menos. Se muestra donde el profe ve algo de ese estudiante (lista, ficha,
 * pantalla de la clase) hasta que confirma con un clic que ya habló con él
 * (Gelfis 2026-12-12).
 */
export function AvisoRenovacion({
  id, studentName, restantes, soloLectura = false, compact = false,
}: {
  id: string; studentName: string; restantes: number; soloLectura?: boolean; compact?: boolean;
}) {
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done) return null;

  async function confirmar() {
    setBusy(true);
    try {
      const r = await fetch("/api/teacher/avisos-renovacion", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }),
      });
      if (r.ok) setDone(true);
    } finally { setBusy(false); }
  }

  const nombre = studentName.split(/\s+/)[0];
  return (
    <div className={`rounded-xl border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100 whitespace-normal ${compact ? "mt-1.5 px-2.5 py-1.5 text-xs max-w-xs" : "px-3 py-2 text-sm"}`}>
      <p>
        <span className="font-semibold">A {nombre} le quedan {restantes} {restantes === 1 ? "clase" : "clases"}.</span>{" "}
        Pregúntale por sus próximos pasos y muéstrale los{" "}
        <a href={PLANES_URL} target="_blank" rel="noreferrer" className="underline font-medium">planes actuales</a>.
        {" "}Si ya llegó a su meta, ofrécele el Plan Club.
      </p>
      <button
        type="button"
        onClick={confirmar}
        disabled={soloLectura || busy}
        title={soloLectura ? "En «Ver como» no se puede confirmar" : undefined}
        className="mt-1.5 rounded-full bg-amber-900 text-white hover:bg-amber-800 disabled:opacity-50 px-3 py-1 text-xs font-semibold transition-colors"
      >
        {busy ? "Guardando…" : "Ya hablé con mi estudiante"}
      </button>
    </div>
  );
}
