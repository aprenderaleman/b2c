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

  const run = () => {
    setError(null);
    start(async () => {
      const res = await fetch("/api/teacher/club", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sesionId, action }),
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
      <button type="button" onClick={run} disabled={pending}
              className={action === "claim"
                ? "rounded-full bg-brand-600 hover:bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                : "text-xs text-slate-500 dark:text-slate-400 hover:underline disabled:opacity-50"}>
        {pending ? "Guardando…" : label}
      </button>
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300 text-right max-w-[16rem]">{error}</p>}
    </div>
  );
}
