"use client";

import { useState, useTransition } from "react";
import type { LeadTeamMember, LeadTeamNote, TeamCloseRate } from "@/lib/lead-team";

const GOAL = 30;  // = CLOSE_RATE_GOAL (lib/lead-team.ts no se importa en cliente)

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Berlin" });

function waLink(phone: string) {
  const digits = phone.replace(/[^\d]/g, "");
  return digits ? `https://wa.me/${digits}` : null;
}

export function TeamList({ members, rates, currentUserId, readOnly }: {
  members: LeadTeamMember[];
  rates: Record<string, TeamCloseRate>;
  currentUserId: string;
  readOnly: boolean;
}) {
  if (!members.length) {
    return <p className="text-sm text-slate-500 dark:text-slate-400">Aún no hay otros profes activos.</p>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {members.map(m => <MemberCard key={m.teacher_id} m={m} rate={rates[m.teacher_id]} currentUserId={currentUserId} readOnly={readOnly} />)}
    </div>
  );
}

function MemberCard({ m, rate, currentUserId, readOnly }: { m: LeadTeamMember; rate?: TeamCloseRate; currentUserId: string; readOnly: boolean }) {
  const [notes, setNotes] = useState<LeadTeamNote[]>(m.notes);
  const [draft, setDraft] = useState("");
  const [open, setOpen]   = useState(false);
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

      <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
        <button
          type="button"
          onClick={() => setOpen(o => !o)}
          className="text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-brand-600 dark:hover:text-brand-400"
          aria-expanded={open}
        >
          Notas · {notes.length} {open ? "▴" : "▾"}
        </button>

        {open && (
          <div className="space-y-3">
            {!readOnly && (
              <div className="space-y-2">
                <textarea
                  value={draft}
                  onChange={e => setDraft(e.target.value)}
                  placeholder="Ej.: primera sesión el 4/12, revisar cómo planifica las clases A1…"
                  rows={3}
                  maxLength={5000}
                  className="input-text w-full resize-y min-h-[72px]"
                  disabled={pending}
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
              </div>
            )}
            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            {notes.length === 0
              ? <p className="text-sm text-slate-400">Sin notas todavía.</p>
              : <ul className="space-y-2">
                  {notes.map(n => (
                    <li key={n.id} className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{n.author_name} · {fmtDate(n.created_at)}</span>
                        {!readOnly && n.author_id === currentUserId && (
                          <button type="button" onClick={() => remove(n.id)} disabled={pending} className="hover:text-red-600">
                            Borrar
                          </button>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{n.content}</p>
                    </li>
                  ))}
                </ul>}
          </div>
        )}
      </div>
    </section>
  );
}
