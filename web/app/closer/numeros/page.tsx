import { redirect } from "next/navigation";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { getCloserNumeros } from "@/lib/closer-commissions";

export const metadata = { title: "Mis numeros · Closer" };
export const dynamic = "force-dynamic";

const RANGO_ORDER = ["rookie", "closer", "elite", "master"];
const RANGO_PCT: Record<string, number> = { rookie: 8, closer: 10, elite: 12, master: 15 };

function fmtEur(cents: number): string {
  return (cents / 100).toLocaleString("es", { minimumFractionDigits: 2 });
}
const fmtPct = (n: number) => `${String(n).replace(".", ",")} %`;

/**
 * Mis números del closer (reescrito Gelfis 2026-12-02): cartera real (no
 * solo lo asignado este mes), cobertura de contacto, actividad y cierres
 * del mes. Con tarifas fijas pactadas (mig 167) muestra su tarifa y oculta
 * rangos y bono de rescate, que no aplican a su acuerdo.
 */
export default async function CloserNumerosPage() {
  const session = await requireRoleWithImpersonation(["closer", "admin", "superadmin"], "closer");
  if (session.user.role !== "closer") redirect("/admin");

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const n = await getCloserNumeros(session.user.id, monthStart, monthEnd);

  const monthLabel = monthStart.toLocaleDateString("es", { month: "long", year: "numeric" });
  const currentIdx = RANGO_ORDER.indexOf(n.rango);
  const nextRango = !n.tarifaFija && currentIdx >= 0 && currentIdx < RANGO_ORDER.length - 1 ? RANGO_ORDER[currentIdx + 1] : null;

  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Mis numeros</h1>

      {/* Hero: close rate del mes + tarifa */}
      <section className="rounded-3xl bg-gradient-to-br from-brand-50 to-white dark:from-brand-500/5 dark:to-slate-900 border border-brand-200 dark:border-brand-500/20 p-6">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <p className="text-xs uppercase tracking-wider text-brand-600 dark:text-brand-400">
              Close rate — {monthLabel}
            </p>
            <p className="text-5xl font-extrabold text-slate-900 dark:text-slate-50 mt-1">
              {fmtPct(n.closeRateMes)}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {n.cierresMes} cierre{n.cierresMes === 1 ? "" : "s"} de {n.contactadosMes} lead{n.contactadosMes === 1 ? "" : "s"} contactado{n.contactadosMes === 1 ? "" : "s"} este mes
            </p>
          </div>
          <div className="text-right">
            {n.tarifaFija ? (
              <>
                <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">Tu tarifa</p>
                <p className="text-lg font-bold text-brand-600 dark:text-brand-400">
                  {fmtPct(n.tarifaFija.unicoPct)} pago único
                </p>
                <p className="text-lg font-bold text-brand-600 dark:text-brand-400">
                  {fmtPct(n.tarifaFija.suscripcionPct)} 1.ª mensualidad
                </p>
              </>
            ) : (
              <>
                <p className="text-3xl font-bold text-brand-600 dark:text-brand-400 capitalize">{n.rango}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">Comisión: {RANGO_PCT[n.rango] ?? 8} %</p>
                {nextRango && (
                  <p className="text-xs text-slate-400 dark:text-slate-500 capitalize">
                    Siguiente: {nextRango} ({RANGO_PCT[nextRango]} %)
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {/* Cartera */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">Tu cartera</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard label="Leads asignados" value={n.cartera} hint={`${n.carteraActiva} activos`} />
          <StatCard label="Trabajados" value={n.trabajados} hint="con al menos un contacto" />
          <StatCard label="Cobertura" value={fmtPct(n.cobertura)} hint="trabajados / asignados" accent />
          <StatCard label="Perdidos" value={n.perdidos} hint="no interesados" />
        </div>
      </section>

      {/* Actividad del mes */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
          Actividad — {monthLabel}
        </h2>
        <div className="grid grid-cols-3 gap-3">
          <StatCard label="Leads contactados" value={n.contactadosMes} />
          <StatCard label="Acciones registradas" value={n.accionesMes} />
          <StatCard label="Cierres" value={n.cierresMes} accent />
        </div>
      </section>

      {/* Comisiones del mes */}
      <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
          Comisiones — {monthLabel}
        </h2>
        <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400">
          {fmtEur(n.comisionesMesCents)} EUR
        </p>
        {!n.tarifaFija && n.comisionesByTipo.bono_rescate > 0 && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Incluye {fmtEur(n.comisionesByTipo.bono_rescate)} EUR de bono de rescate (+3 % en no-shows recuperados).
          </p>
        )}
        <p className="text-xs text-slate-400 dark:text-slate-500">
          Solo cuentan las ventas ya cobradas que el sistema te atribuye (contacto registrado antes del pago).
        </p>
      </section>
    </main>
  );
}

function StatCard({ label, value, hint, accent }: {
  label: string; value: string | number; hint?: string; accent?: boolean;
}) {
  return (
    <div className={`rounded-2xl border p-5 ${
      accent
        ? "bg-brand-50 dark:bg-brand-500/10 border-brand-200 dark:border-brand-500/30"
        : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800"
    }`}>
      <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wide">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-50">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">{hint}</p>}
    </div>
  );
}
