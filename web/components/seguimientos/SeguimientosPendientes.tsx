"use client";

/**
 * Lista "Seguimientos pendientes" arriba de Clases de prueba (Gelfis
 * 2026-12-31). El profe ve los suyos; el admin ve los de todos.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SeguimientoRow, SeguimientoResultado } from "@/lib/seguimientos";
import { SeguimientoModal } from "./SeguimientoModal";

const RESULTADOS: Array<{ key: SeguimientoResultado; label: string }> = [
  { key: "inscrito",      label: "✅ Se inscribe" },
  { key: "pensando",      label: "🤔 Lo está pensando" },
  { key: "no_contesto",   label: "📵 No contestó" },
  { key: "no_interesado", label: "✖️ No le interesa" },
];

function fmt(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    timeZone: "Europe/Berlin",
  });
}

export function SeguimientosPendientes({
  rows, isAdmin = false,
}: {
  rows: SeguimientoRow[];
  isAdmin?: boolean;
}) {
  const router = useRouter();
  const [closingId, setClosingId] = useState<string | null>(null);
  const [nota, setNota] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reschedule, setReschedule] = useState<SeguimientoRow | null>(null);
  const [next, setNext] = useState<SeguimientoRow | null>(null);

  if (rows.length === 0) return null;
  const now = Date.now();
  const vencidos = rows.filter(r => new Date(r.scheduledAt).getTime() < now).length;

  const patch = async (id: string, body: Record<string, unknown>): Promise<boolean> => {
    setError(null); setBusy(id);
    try {
      const res = await fetch(`/api/teacher/seguimientos/${id}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data?.message ?? "No se pudo guardar. Inténtalo de nuevo."); return false; }
      return true;
    } catch {
      setError("No se pudo guardar. Revisa tu conexión.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const done = async (r: SeguimientoRow, resultado: SeguimientoResultado) => {
    const ok = await patch(r.id, { action: "done", resultado, nota: nota.trim() || null });
    if (!ok) return;
    setClosingId(null); setNota("");
    if (resultado === "pensando" || resultado === "no_contesto") setNext(r);
    router.refresh();
  };

  const cancel = async (r: SeguimientoRow) => {
    if (!window.confirm(`¿Cancelar el seguimiento con ${r.leadName ?? "este lead"}?`)) return;
    if (await patch(r.id, { action: "cancel" })) router.refresh();
  };

  return (
    <section className="rounded-2xl border border-teal-200 dark:border-teal-500/30 bg-teal-50/60 dark:bg-teal-500/5 p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-teal-900 dark:text-teal-100">
          📞 Seguimientos pendientes ({rows.length})
        </h2>
        {vencidos > 0 && (
          <span className="text-[11px] font-semibold uppercase tracking-wide rounded-full border px-2 py-0.5 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30">
            {vencidos} vencido{vencidos !== 1 ? "s" : ""}
          </span>
        )}
      </div>

      {error && <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

      <ul className="space-y-2">
        {rows.map(r => {
          const vencido = new Date(r.scheduledAt).getTime() < now;
          const wa = r.leadWhatsapp ? r.leadWhatsapp.replace(/[^\d]/g, "") : null;
          const leadHref = isAdmin ? `/admin/leads/${r.leadId}` : `/profesor/leads/${r.leadId}`;
          const closing = closingId === r.id;
          return (
            <li key={r.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className={`font-mono text-xs capitalize ${vencido ? "text-red-600 dark:text-red-400 font-semibold" : "text-slate-600 dark:text-slate-300"}`}>
                      {fmt(r.scheduledAt)}
                    </span>
                    {vencido && <span className="text-[10px] font-bold uppercase text-red-600 dark:text-red-400">Vencido</span>}
                    <Link href={leadHref} className="font-semibold text-slate-900 dark:text-slate-50 hover:underline">
                      {r.leadName ?? "Lead"}
                    </Link>
                    {isAdmin && r.ownerName && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">· {r.ownerName}</span>
                    )}
                  </div>
                  {r.note && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{r.note}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {wa && (
                    <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"
                      className="rounded-full border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/20">
                      WhatsApp ↗
                    </a>
                  )}
                  <button type="button" disabled={busy === r.id}
                    onClick={() => { setClosingId(closing ? null : r.id); setNota(""); setError(null); }}
                    className="rounded-full bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white px-3 py-1.5 text-xs font-semibold">
                    {closing ? "Cerrar" : "Marcar resultado"}
                  </button>
                  <button type="button" disabled={busy === r.id} onClick={() => setReschedule(r)}
                    className="rounded-full border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                    Cambiar fecha
                  </button>
                  <button type="button" disabled={busy === r.id} onClick={() => cancel(r)}
                    className="rounded-full px-2 py-1.5 text-xs font-medium text-slate-400 hover:text-red-600 dark:hover:text-red-400">
                    Cancelar
                  </button>
                </div>
              </div>

              {closing && (
                <div className="mt-3 border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
                  <input type="text" value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)}
                    placeholder="Nota (opcional): qué te dijo"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100" />
                  <div className="flex flex-wrap gap-1.5">
                    {RESULTADOS.map(o => (
                      <button key={o.key} type="button" disabled={busy === r.id} onClick={() => done(r, o.key)}
                        className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60">
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {reschedule && (
        <SeguimientoModal
          leadId={reschedule.leadId}
          leadName={reschedule.leadName ?? "Lead"}
          seguimientoId={reschedule.id}
          onClose={() => setReschedule(null)}
          onSaved={() => { setReschedule(null); router.refresh(); }}
        />
      )}
      {next && (
        <SeguimientoModal
          leadId={next.leadId}
          leadName={next.leadName ?? "Lead"}
          onClose={() => setNext(null)}
          onSaved={() => { setNext(null); router.refresh(); }}
        />
      )}
    </section>
  );
}
