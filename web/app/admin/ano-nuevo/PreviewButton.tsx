"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { NewYearThanksModal } from "@/components/seasonal/NewYearThanksModal";

/** Abre el popup tal como lo verá un estudiante (con profe de ejemplo). */
export default function PreviewButton({ firstName }: { firstName: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl bg-[#14213A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1E2F55] dark:bg-amber-400 dark:text-slate-900"
      >
        Ver el popup
      </button>
      {open && (
        <NewYearThanksModal
          preview
          firstName={firstName}
          teacherName="Jonathan"
          onClose={() => { setOpen(false); router.refresh(); }}
        />
      )}
    </>
  );
}
