"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function ClubTeacherSelect({ sesionId, teacherId, teachers }: {
  sesionId: string;
  teacherId: string | null;
  teachers: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [value, setValue] = useState(teacherId ?? "");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = () => {
    if (!value || value === teacherId) return;
    setMsg(null);
    start(async () => {
      const res = await fetch("/api/admin/club", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sesionId, teacherId: value }),
      }).catch(() => null);
      const j = res ? ((await res.json().catch(() => null)) as { message?: string; skipped?: number } | null) : null;
      if (!res?.ok) { setMsg({ ok: false, text: j?.message ?? "No se pudo asignar." }); return; }
      setMsg({ ok: true, text: j?.skipped ? `Asignado. ${j.skipped} alumnos no se pudieron meter en el aula (solape).` : "Asignado." });
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <select value={value} onChange={e => setValue(e.target.value)} disabled={pending}
                aria-label="Profe de la sesión"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm">
          <option value="">Sin profe</option>
          {teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button type="button" onClick={save} disabled={pending || !value || value === teacherId}
                className="rounded-lg bg-brand-600 hover:bg-brand-700 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          {pending ? "Guardando…" : teacherId ? "Cambiar" : "Asignar"}
        </button>
      </div>
      {msg && <p className={`text-xs ${msg.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>{msg.text}</p>}
    </div>
  );
}
