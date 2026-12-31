"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SeguimientoModal } from "./SeguimientoModal";

/** Botón "Agendar seguimiento" + su modal. Refresca la página al guardar. */
export function AgendarSeguimientoButton({
  leadId, leadName, className, label = "📞 Agendar seguimiento",
}: {
  leadId: string;
  leadName: string;
  className?: string;
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? "text-xs font-semibold rounded-full border border-teal-300 dark:border-teal-500/40 bg-teal-100 dark:bg-teal-500/15 px-3 py-1.5 text-teal-800 dark:text-teal-200 hover:bg-teal-200 dark:hover:bg-teal-500/25"}
      >
        {label}
      </button>
      {open && (
        <SeguimientoModal
          leadId={leadId}
          leadName={leadName}
          onClose={() => setOpen(false)}
          onSaved={() => { setOpen(false); router.refresh(); }}
        />
      )}
    </>
  );
}
