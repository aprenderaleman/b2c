"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { NewYearThanksModal, type NyAudience } from "@/components/seasonal/NewYearThanksModal";

/** Abre el popup tal como lo verá un estudiante o un profe (con datos de ejemplo). */
export default function PreviewButton({ audience, firstName }: { audience: NyAudience; firstName: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl bg-[#14213A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1E2F55] dark:bg-amber-400 dark:text-slate-900"
      >
        {audience === "teacher" ? "Ver el popup de profes" : "Ver el popup de estudiantes"}
      </button>
      {open && (
        <NewYearThanksModal
          preview
          audience={audience}
          firstName={firstName}
          teacherName={audience === "teacher" ? null : "Jonathan"}
          onClose={() => { setOpen(false); router.refresh(); }}
        />
      )}
    </>
  );
}
