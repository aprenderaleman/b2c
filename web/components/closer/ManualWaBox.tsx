"use client";

/**
 * Caja de "WhatsApp para enviar a mano" del closer (Gelfis 2026-12-02):
 * en TODAS sus acciones el WhatsApp no sale automático — el closer copia
 * el texto o lo abre en su WhatsApp. El email, si aplica, ya salió solo.
 * Mismo patrón que el setter.
 */

import { useState } from "react";

export type ManualWa = { text: string; link: string | null; emailSent?: boolean | null };

export function ManualWaBox({ wa, emailLine = true }: { wa: ManualWa; emailLine?: boolean }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(wa.text);
      setCopied(true);
    } catch {
      // Sin permiso de portapapeles: el texto queda visible para copiar a mano.
    }
  };

  return (
    <div className="space-y-3 text-left">
      {emailLine && wa.emailSent !== null && wa.emailSent !== undefined && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {wa.emailSent
            ? "✅ Email enviado al lead automáticamente."
            : "⚠️ No se envió email (el lead no tiene email o falló)."}
        </p>
      )}
      {wa.text ? (
        <>
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            📲 El WhatsApp no sale solo: cópialo y envíalo tú desde tu WhatsApp.
          </p>
          <p className="whitespace-pre-wrap rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3 text-sm text-slate-800 dark:text-slate-200 max-h-72 overflow-y-auto">
            {wa.text}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Adapta el mensaje al lead si hace falta.</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={copy}
              className={`text-sm font-semibold rounded-full border px-4 py-2 transition-colors ${copied
                ? "border-emerald-300 bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                : "border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"}`}
            >
              {copied ? "✓ Copiado" : "📋 Copiar mensaje"}
            </button>
            {wa.link && (
              <a
                href={wa.link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-semibold rounded-full bg-emerald-500 hover:bg-emerald-600 text-white px-4 py-2 transition-colors"
              >
                💬 Abrir en WhatsApp
              </a>
            )}
          </div>
        </>
      ) : (
        <p className="text-sm text-slate-500 dark:text-slate-400">El lead no tiene WhatsApp registrado.</p>
      )}
    </div>
  );
}
