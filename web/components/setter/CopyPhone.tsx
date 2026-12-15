"use client";

import { useState } from "react";

/**
 * Número del lead que se COPIA al hacer clic (Gelfis 2026-12-15). Sirve
 * dentro de filas que son enlaces: el clic no navega a la ficha.
 */
export function CopyPhone({ phone, className = "" }: { phone: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* sin permiso de portapapeles: el número queda visible */ }
  };

  return (
    <button
      type="button"
      onClick={copy}
      title="Copiar número"
      className={`font-mono text-sm rounded-md px-1.5 py-0.5 transition-colors ${copied
        ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
        : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-brand-600 dark:hover:text-brand-400"} ${className}`}
    >
      {copied ? "✓ Copiado" : `📋 ${phone}`}
    </button>
  );
}
