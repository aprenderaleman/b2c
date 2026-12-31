"use client";

/**
 * Modal para agendar (o cambiar de fecha) un seguimiento con un lead
 * (Gelfis 2026-12-31). Fecha y hora en reloj de Berlín, como el resto
 * de la plataforma. No envía nada al lead.
 */

import { useState } from "react";
import { berlinWallClockToIso } from "@/lib/schedule";

const BERLIN = "Europe/Berlin";

function berlinYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN }).format(d);
}
function berlinHm(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: BERLIN, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}
/** Próxima media hora en punto, en reloj de Berlín. */
function nextHalfHour(): string {
  const [h, m] = berlinHm(new Date()).split(":").map(Number);
  const total = Math.min(h * 60 + m + (30 - (m % 30)), 23 * 60 + 30);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
function addDays(n: number): string {
  return berlinYmd(new Date(Date.now() + n * 24 * 3_600_000));
}

const CHIPS = [
  { label: "Hoy", days: 0 },
  { label: "Mañana", days: 1 },
  { label: "En 2 días", days: 2 },
  { label: "En una semana", days: 7 },
];

export function SeguimientoModal({
  leadId, leadName, seguimientoId, initialNote, onClose, onSaved,
}: {
  leadId: string;
  leadName: string;
  /** Si viene, cambia la fecha de un seguimiento existente. */
  seguimientoId?: string;
  initialNote?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(addDays(1));
  const [time, setTime] = useState(nextHalfHour());
  const [note, setNote] = useState(initialNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editing = Boolean(seguimientoId);

  const save = async () => {
    setError(null);
    if (!date || !time) { setError("Elige el día y la hora."); return; }
    const scheduledAt = berlinWallClockToIso(date, time);
    if (new Date(scheduledAt).getTime() < Date.now()) { setError("Elige una fecha y hora futuras."); return; }
    setSaving(true);
    try {
      const res = editing
        ? await fetch(`/api/teacher/seguimientos/${seguimientoId}`, {
            method: "PATCH", headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "reschedule", scheduledAt }),
          })
        : await fetch(`/api/teacher/leads/${leadId}/seguimientos`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ scheduledAt, note: note.trim() || null }),
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data?.message ?? "No se pudo guardar. Inténtalo de nuevo."); return; }
      onSaved();
    } catch {
      setError("No se pudo guardar. Revisa tu conexión.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog" aria-modal
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
        <header className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              📞 {editing ? "Cambiar fecha del seguimiento" : "Agendar seguimiento"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Con {leadName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar"
            className="rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">✕</button>
        </header>

        <div className="px-5 py-4 space-y-4 text-sm">
          <div className="flex flex-wrap gap-2">
            {CHIPS.map(c => {
              const ymd = addDays(c.days);
              const on = date === ymd;
              return (
                <button key={c.label} type="button" onClick={() => setDate(ymd)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${on
                    ? "border-teal-500 bg-teal-50 dark:bg-teal-500/15 text-teal-800 dark:text-teal-200"
                    : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"}`}>
                  {c.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Día</span>
              <input type="date" value={date} min={addDays(0)} onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100" />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Hora (Berlín)</span>
              <input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100" />
            </label>
          </div>

          {!editing && (
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Nota (opcional)</span>
              <input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)}
                placeholder="Ej.: lo consulta con su pareja, le interesa el Viajero"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100" />
            </label>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Aparece en tu calendario y te lo recordamos 30 minutos antes. Al lead no se le envía nada.
          </p>

          {error && <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-secondary text-xs">Cancelar</button>
            <button type="button" onClick={save} disabled={saving}
              className="rounded-full bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold">
              {saving ? "Guardando…" : editing ? "Guardar fecha" : "Agendar"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
