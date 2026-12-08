"use client";

import { useState, useTransition } from "react";
import type { LeadTeamMember, LeadTeamNote, TeamCloseRate, TeamAvailability } from "@/lib/lead-team";

const GOAL = 30;  // = CLOSE_RATE_GOAL (lib/lead-team.ts no se importa en cliente)

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Berlin" });

function waLink(phone: string) {
  const digits = phone.replace(/[^\d]/g, "");
  return digits ? `https://wa.me/${digits}` : null;
}

export function TeamList({ members, rates, availability, currentUserId }: {
  members: LeadTeamMember[];
  rates: Record<string, TeamCloseRate>;
  availability: Record<string, TeamAvailability>;
  currentUserId: string;   // autor real (el líder, o el admin en "Ver como")
}) {
  if (!members.length) {
    return <p className="text-sm text-slate-500 dark:text-slate-400">Aún no hay otros profes activos.</p>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {members.map(m => <MemberCard key={m.teacher_id} m={m} rate={rates[m.teacher_id]} av={availability[m.teacher_id]} currentUserId={currentUserId} />)}
    </div>
  );
}

function MemberCard({ m, rate, av, currentUserId }: { m: LeadTeamMember; rate?: TeamCloseRate; av?: TeamAvailability; currentUserId: string }) {
  const [notes, setNotes] = useState<LeadTeamNote[]>(m.notes);
  const [draft, setDraft] = useState("");
  const [open, setOpen]   = useState(true);   // notas guardadas visibles por defecto
  const [error, setError] = useState<string | null>(null);
  const [pending, start]  = useTransition();
  const wa = m.phone ? waLink(m.phone) : null;

  const save = () => {
    const content = draft.trim();
    if (!content) return;
    setError(null);
    start(async () => {
      const res = await fetch("/api/teacher/team-notes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teacherId: m.teacher_id, content }),
      }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res?.ok || !data?.note) { setError("No se pudo guardar la nota. Inténtalo de nuevo."); return; }
      setNotes([data.note as LeadTeamNote, ...notes]);
      setDraft("");
    });
  };

  const remove = (noteId: string) => {
    if (!confirm("¿Borrar esta nota? No se puede deshacer.")) return;
    setError(null);
    start(async () => {
      const res = await fetch("/api/teacher/team-notes", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId }),
      }).catch(() => null);
      if (!res?.ok) { setError("No se pudo borrar la nota."); return; }
      setNotes(notes.filter(n => n.id !== noteId));
    });
  };

  return (
    <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">{m.name}</h2>
          {m.since && <p className="text-xs text-slate-500 dark:text-slate-400">En el equipo desde {fmtDate(m.since)}</p>}
        </div>
        {rate?.rate != null && (
          <span
            title={`Tasa de cierre: ${rate.conversions} de ${rate.trials} pruebas (objetivo ${GOAL} %)`}
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${rate.rate >= GOAL
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}
          >
            Cierre {Math.round(rate.rate)} %
          </span>
        )}
      </div>

      <dl className="space-y-1 text-sm">
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-slate-500 dark:text-slate-400">Email</dt>
          <dd className="min-w-0 break-all">
            <a href={`mailto:${m.email}`} className="text-brand-600 dark:text-brand-400 hover:underline">{m.email}</a>
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-slate-500 dark:text-slate-400">Teléfono</dt>
          <dd className="min-w-0">
            {m.phone
              ? <>
                  <a href={`tel:${m.phone.replace(/\s+/g, "")}`} className="text-brand-600 dark:text-brand-400 hover:underline">{m.phone}</a>
                  {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs text-slate-500 dark:text-slate-400 hover:underline">WhatsApp</a>}
                </>
              : <span className="text-slate-400">—</span>}
          </dd>
        </div>
      </dl>

      {av && <AvailabilityBlock av={av} />}

      <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Notas sobre {m.name.split(" ")[0]}</p>
        <textarea
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder="Ej.: primera sesión el 4/12, revisar cómo planifica las clases A1…"
          rows={3}
          maxLength={5000}
          className="input-text w-full resize-y min-h-[72px]"
          disabled={pending}
          aria-label={`Nueva nota sobre ${m.name}`}
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={save}
            disabled={pending || !draft.trim()}
            className="btn-primary text-sm disabled:opacity-50"
          >
            {pending ? "Guardando…" : "Guardar nota"}
          </button>
        </div>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        {notes.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setOpen(o => !o)}
              className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400"
              aria-expanded={open}
            >
              {notes.length} nota{notes.length === 1 ? "" : "s"} guardada{notes.length === 1 ? "" : "s"} {open ? "▴" : "▾"}
            </button>
            {open && (
              <ul className="space-y-2">
                {notes.map(n => (
                  <li key={n.id} className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{n.author_name} · {fmtDate(n.created_at)}</span>
                      {n.author_id === currentUserId && (
                        <button type="button" onClick={() => remove(n.id)} disabled={pending} className="hover:text-red-600">
                          Borrar
                        </button>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{n.content}</p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// Lunes primero; 0 = domingo (igual que teacher_availability.day_of_week).
const WEEK = [
  { d: 1, l: "Lun" }, { d: 2, l: "Mar" }, { d: 3, l: "Mié" }, { d: 4, l: "Jue" },
  { d: 5, l: "Vie" }, { d: 6, l: "Sáb" }, { d: 0, l: "Dom" },
];
const fmtHours = (min: number) => `${Math.round((min / 60) * 10) / 10}`.replace(".", ",");
const fmtDay = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Horario semanal del colega (hora de Berlín), solo franjas — sin alumnos. */
function AvailabilityBlock({ av }: { av: TeamAvailability }) {
  const [open, setOpen] = useState(false);
  const hasAny = av.weeklyMinutes > 0;
  return (
    <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="flex w-full items-baseline justify-between gap-2 text-left"
      >
        <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
          Disponibilidad {open ? "▴" : "▾"}
        </span>
        <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
          {hasAny ? `${fmtHours(av.weeklyMinutes)} h/semana` : "sin horario"}
          {av.updatedAt && ` · cambiada el ${fmtDate(av.updatedAt)}`}
        </span>
      </button>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Próximos 14 días: {av.upcomingRegular} clase{av.upcomingRegular === 1 ? "" : "s"} con alumnos · {av.upcomingTrials} prueba{av.upcomingTrials === 1 ? "" : "s"}
        {av.exceptions.length > 0 && ` · ${av.exceptions.length} cambio${av.exceptions.length === 1 ? "" : "s"} puntual${av.exceptions.length === 1 ? "" : "es"} este mes`}
      </p>
      {open && (
        <div className="space-y-2">
          <ul className="space-y-1 text-sm">
            {WEEK.map(({ d, l }) => {
              const slots = av.days[d] ?? [];
              return (
                <li key={d} className="flex gap-2">
                  <span className="w-9 shrink-0 text-slate-500 dark:text-slate-400">{l}</span>
                  <span className={`tabular-nums ${slots.length ? "text-slate-800 dark:text-slate-100" : "text-slate-400"}`}>
                    {slots.length ? slots.join(" · ") : "—"}
                  </span>
                </li>
              );
            })}
          </ul>
          {av.exceptions.length > 0 && (
            <ul className="space-y-1 text-xs">
              {av.exceptions.map((e, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className={`rounded-full px-1.5 font-medium ${e.kind === "apertura"
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                    : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"}`}>
                    {e.kind === "apertura" ? "Abre" : "Bloquea"}
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">{fmtDay(e.date)} · {e.start}–{e.end}</span>
                  {e.reason && <span className="text-slate-500 dark:text-slate-400">({e.reason})</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-slate-400">Hora de Berlín.</p>
        </div>
      )}
    </div>
  );
}
