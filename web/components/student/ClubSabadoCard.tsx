"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ClubStudentView } from "@/lib/club";

/**
 * Tarjeta del Club de conversación de los sábados en el inicio del
 * alumno (Gelfis 2026-12-09). Asistir es opcional: el alumno confirma
 * con "Voy a asistir" y puede cancelar hasta el viernes a las 18:00.
 */
export function ClubSabadoCard({ club }: { club: ClubStudentView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const act = (action: "join" | "leave") => {
    setError(null);
    start(async () => {
      try {
        const res = await fetch("/api/student/club", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sesionId: club.sesionId, action }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => null)) as { message?: string } | null;
          setError(j?.message ?? "No se pudo completar. Intenta de nuevo.");
          return;
        }
        router.refresh();
      } catch {
        setError("Sin conexión. Intenta de nuevo.");
      }
    });
  };

  const fecha = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" }).format(new Date(club.scheduledAt));
  const hora = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date(club.scheduledAt));

  return (
    <section className="rounded-3xl border border-brand-200 dark:border-brand-500/30 bg-brand-50/60 dark:bg-brand-500/10 p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
            Club de conversación
          </h2>
          <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-50">
            <span className="capitalize">{fecha}</span> · <span className="font-mono">{hora}</span> (hora de Berlín)
          </p>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Clase grupal para soltarte a hablar con otros estudiantes. {club.durationMinutes} minutos
            {club.teacherName ? `, con ${club.teacherName}` : ""}. Está incluida en tu plan y no descuenta de tus clases individuales.
          </p>
          {(club.inscritos > 0 || club.usadas > 0) && (
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              {club.inscritos > 0 && `${club.inscritos} ${club.inscritos === 1 ? "estudiante anotado" : "estudiantes anotados"}`}
              {club.inscritos > 0 && club.usadas > 0 && " · "}
              {club.usadas > 0 && <>Llevas {club.usadas} {club.usadas === 1 ? "clase" : "clases"} del club</>}
            </p>
          )}
        </div>

        <div className="shrink-0 flex flex-col items-stretch gap-2 w-full sm:w-auto">
          {club.inscrito ? (
            <>
              <span className="inline-flex items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                ✓ Confirmaste tu asistencia
              </span>
              {club.classId && (
                <Link href={`/estudiante/clases/${club.classId}`} className="text-center text-xs text-brand-700 dark:text-brand-300 hover:underline">
                  Ver la clase →
                </Link>
              )}
              {club.canLeave && (
                <button type="button" onClick={() => act("leave")} disabled={pending}
                        className="text-xs text-slate-500 dark:text-slate-400 hover:underline disabled:opacity-50">
                  {pending ? "Guardando…" : "Ya no puedo ir"}
                </button>
              )}
            </>
          ) : club.canJoin ? (
            <button type="button" onClick={() => act("join")} disabled={pending}
                    className="rounded-full bg-brand-600 hover:bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
              {pending ? "Guardando…" : "Voy a asistir"}
            </button>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">La clase ya empezó.</span>
          )}
        </div>
      </div>

      {club.inscrito && !club.canLeave && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          El plazo para cancelar tu asistencia terminó el viernes a las 18:00.
        </p>
      )}
      {club.inscrito && !club.classId && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Te avisaremos cuando el aula esté lista; la clase aparecerá en tus próximas clases.
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
  );
}
