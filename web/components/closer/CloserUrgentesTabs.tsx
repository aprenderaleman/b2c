"use client";

/**
 * Pestañas de /closer/urgentes (CRM Closer F2, Gelfis 2026-11-25).
 * Patrón visual de SetterUrgentesTabs: botones role="tab" con contador,
 * filas que enlazan a la ficha del lead.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CloserUrgenteItem, CloserUrgentes } from "@/lib/closer-urgentes";

type TabKey = "bono" | "post_trial" | "no_show" | "antiguo" | "seguimiento" | "otro";

const TAB_META: Record<TabKey, { label: string; empty: string }> = {
  bono:        { label: "1️⃣ 🎁 Bono activo",        empty: "Nadie con bono corriendo ahora mismo." },
  post_trial:  { label: "2️⃣ Post-trial sin cierre", empty: "Nadie pendiente de cierre. 🎉" },
  no_show:     { label: "3️⃣ No asistieron",         empty: "Sin no-shows pendientes." },
  antiguo:     { label: "4️⃣ Antiguos",              empty: "Sin leads antiguos asignados." },
  seguimiento: { label: "5️⃣ En seguimiento",        empty: "Aún no has contactado a nadie sin cerrar." },
  otro:        { label: "🔒 Con otro closer",        empty: "Nadie más está trabajando tus leads." },
};

export function CloserUrgentesTabs({ data }: { data: CloserUrgentes }) {
  const [tab, setTab] = useState<TabKey>("bono");

  const items: Record<TabKey, CloserUrgenteItem[]> = {
    bono: data.bono,
    post_trial: data.postTrial,
    no_show: data.noShows,
    antiguo: data.antiguos,
    seguimiento: data.seguimiento,
    otro: data.conOtro,
  };
  // "Con otro closer" solo aparece cuando hay alguno.
  const tabs = (Object.keys(TAB_META) as TabKey[]).filter((k) => k !== "otro" || data.conOtro.length > 0);

  return (
    <div>
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map((key) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
              tab === key
                ? "bg-brand-600 border-brand-600 text-white"
                : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            }`}
          >
            {TAB_META[key].label}
            <span className={`ml-2 inline-block rounded-full px-2 text-xs ${
              tab === key ? "bg-white/20" : "bg-slate-100 dark:bg-slate-700"
            }`}>
              {items[key].length}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-4">
        {items[tab].length === 0 ? (
          <p className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
            {TAB_META[tab].empty}
          </p>
        ) : (
          <ul className="space-y-2">
            {items[tab].map((item) => (
              <Row key={item.leadId} item={item} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Row({ item }: { item: CloserUrgenteItem }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
      <Link
        href={`/closer/leads/${item.leadId}`}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1"
      >
        <span className="font-medium text-slate-900 dark:text-slate-100 hover:underline">{item.nombre}</span>

        {item.llevaNombre && (
          <Chip cls="bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30">
            🔒 Lo lleva {item.llevaNombre}{item.llevaAt ? ` · ${fmtFecha(item.llevaAt)}` : ""}
          </Chip>
        )}
        {!item.llevaNombre && item.duenoNombre && (
          <Chip cls="bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30">
            De {item.duenoNombre}
          </Chip>
        )}
        {item.tramo === "bono" && item.enEspera && (
          <Chip cls="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700">
            ⏳ En espera
          </Chip>
        )}
        {(item.tramo === "bono" || item.tramo === "seguimiento") && !item.enEspera && item.bonoRestanteMs !== null && (
          <Chip cls={item.bonoRestanteMs < 6 * 3_600_000
            ? "bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30"
            : "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30"}>
            🎁 Bono: quedan {fmtRestante(item.bonoRestanteMs)}
          </Chip>
        )}
        {item.tramo === "post_trial" && item.trialAttendedAt && (
          <Chip cls="bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30">
            Asistió {fmtFecha(item.trialAttendedAt)} — bono vencido
          </Chip>
        )}
        {item.seguimientoAt && (
          <Chip cls="bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/30">
            📆 Seguimiento pactado: {fmtFecha(item.seguimientoAt)}
          </Chip>
        )}
        {item.tramo === "no_show" && item.trialAbsentAt && (
          <Chip cls="bg-orange-50 dark:bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/30">
            ✗ No asistió {fmtFecha(item.trialAbsentAt)}
          </Chip>
        )}
        {item.tramo === "antiguo" && item.trialAttendedAt && (
          <Chip cls="bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30">
            ✓ Asistió {fmtFecha(item.trialAttendedAt)} — sin cierre
          </Chip>
        )}
        {item.tramo === "antiguo" && !item.trialAttendedAt && item.fechaAsignacion && (
          <Chip cls="bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700">
            Asignado {fmtFecha(item.fechaAsignacion)}
          </Chip>
        )}

        <span className="ml-auto text-xs text-slate-400 dark:text-slate-500">
          {fmtContacto(item)}
        </span>
      </Link>
      <QuickActions item={item} />
    </li>
  );
}

/**
 * Acciones rápidas sin entrar a la ficha (Gelfis 2026-12-14): copiar el
 * número, ver las notas del profe con hover y "No contestó" en un clic.
 */
function QuickActions({ item }: { item: CloserUrgenteItem }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [estado, setEstado] = useState<"idle" | "saving" | "done" | "error">("idle");

  const copiarNumero = async () => {
    if (!item.whatsapp) return;
    try {
      await navigator.clipboard.writeText(item.whatsapp);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* el número queda visible en la ficha */ }
  };

  const noContesto = async () => {
    setEstado("saving");
    try {
      const res = await fetch(`/api/closer/leads/${item.leadId}/no-contesto`, { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
      setEstado("done");
      router.refresh();
    } catch {
      setEstado("error");
    }
  };

  const btn = "rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-60";

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {item.whatsapp && (
        <button
          type="button"
          onClick={copiarNumero}
          title={item.whatsapp}
          className={`${btn} ${copied
            ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"}`}
        >
          {copied ? "✓ Copiado" : "📋 Número"}
        </button>
      )}
      {item.notasProfe.length > 0 && (
        <div className="group relative">
          <button
            type="button"
            className={`${btn} border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300`}
          >
            📝 Profe
          </button>
          <div className="invisible absolute right-0 top-full z-30 mt-1 w-80 max-w-[85vw] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-left shadow-xl opacity-0 transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
            {item.notasProfe.map((n, i) => (
              <div key={i} className={i > 0 ? "mt-2 border-t border-slate-100 dark:border-slate-800 pt-2" : ""}>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {n.autor.split(/\s+/)[0]} · {fmtFecha(n.at)}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-xs text-slate-800 dark:text-slate-200">{n.texto}</p>
              </div>
            ))}
          </div>
        </div>
      )}
      {item.tramo !== "otro" && (
        <button
          type="button"
          onClick={noContesto}
          disabled={estado === "saving" || estado === "done"}
          className={`${btn} ${estado === "done"
            ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            : estado === "error"
              ? "border-red-300 bg-red-50 text-red-700"
              : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"}`}
        >
          {estado === "saving" ? "…" : estado === "done" ? "✓ Registrado" : estado === "error" ? "Reintentar" : "📵 No contestó"}
        </button>
      )}
    </div>
  );
}

function Chip({ children, cls }: { children: React.ReactNode; cls: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}>
      {children}
    </span>
  );
}

function fmtRestante(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function fmtFecha(iso: string): string {
  return new Date(iso).toLocaleDateString("es-ES", {
    timeZone: "Europe/Berlin", day: "numeric", month: "short",
  });
}

function fmtContacto(item: CloserUrgenteItem): string {
  const c = item.ultimoContacto;
  if (!c) return "sin contactos";
  const diff = Date.now() - new Date(c.occurred_at).getTime();
  const min = Math.floor(diff / 60_000);
  const ago = min < 60 ? `hace ${Math.max(1, min)} min`
    : min < 2880 ? `hace ${Math.floor(min / 60)}h`
    : `hace ${Math.floor(min / 1440)}d`;
  const who = c.actor_type === "stiv" ? "Stiv" : (c.actor_name?.split(/\s+/)[0] ?? c.actor_type);
  return `Último contacto: ${ago} (${who})`;
}
