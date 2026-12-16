"use client";

import { useEffect, useState } from "react";

/**
 * Banner del Bono de Navidad en el Inicio del estudiante (Gelfis 2026-12-16).
 *
 * - Tarjeta en la página, no ventana emergente.
 * - Sale cada vez que el estudiante entra; si la cierra con ✕ queda oculta
 *   el resto de la visita (sessionStorage) y vuelve en la siguiente.
 * - El servidor decide si se muestra (fechas de la promo, alumno activo).
 * - Un clic copia un mensaje corto con su enlace personal.
 */
const KEY = "b2c.referral-promo.navidad_2026.closed";

export function ReferralPromoBanner(props: { referrer: number; friend: number; endsLabel: string; shareText: string }) {
  const [hidden, setHidden] = useState(true);   // oculto hasta leer sessionStorage (sin parpadeo)
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try { setHidden(sessionStorage.getItem(KEY) === "1"); } catch { setHidden(false); }
  }, []);

  if (hidden) return null;

  const close = () => {
    setHidden(true);
    try { sessionStorage.setItem(KEY, "1"); } catch { /* sin storage: solo se oculta ahora */ }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.shareText);
    } catch {
      // Fallback para navegadores sin Clipboard API (p. ej. http o WebViews).
      const ta = document.createElement("textarea");
      ta.value = props.shareText;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } finally { document.body.removeChild(ta); }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <section
      aria-label="Bono de Navidad"
      className="relative rounded-3xl border border-emerald-200 dark:border-emerald-500/30 bg-gradient-to-r from-emerald-50 to-red-50 dark:from-emerald-500/10 dark:to-red-500/10 p-5 pr-12"
    >
      <button
        type="button"
        onClick={close}
        aria-label="Cerrar"
        className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800 text-base font-bold"
      >
        ✕
      </button>
      <div className="flex items-start gap-3">
        <span className="text-2xl leading-none" aria-hidden>🎄</span>
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-50">
            Bono de Navidad: invita a un amigo y gana {props.referrer} clases
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Si tu amigo se inscribe en diciembre con tu enlace, tú recibes {props.referrer} clases extra y él {props.friend}.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              onClick={copy}
              className={`h-10 px-4 rounded-xl text-sm font-semibold text-white transition ${copied ? "bg-emerald-600" : "bg-red-600 hover:bg-red-700"}`}
            >
              {copied ? "✓ Copiado. Pégalo en WhatsApp" : "Copiar mensaje con mi enlace"}
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400">Válido hasta el {props.endsLabel}.</span>
          </div>
        </div>
      </div>
    </section>
  );
}
