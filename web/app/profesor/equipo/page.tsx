import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { getLeadTeacherId, listLeadTeam, getTeamCloseRates, getTeamAvailability, CLOSE_RATE_GOAL, CLOSE_RATE_WINDOW_DAYS, type TeamCloseRate } from "@/lib/lead-team";
import { TeamList } from "./TeamList";

export const dynamic = "force-dynamic";
export const metadata = { title: "Equipo · Profesor" };

/**
 * Equipo del profe líder (Gelfis 2026-12-02): contacto de cada colega
 * (email y teléfono) y notas sobre su acompañamiento. Solo is_lead.
 */
export default async function TeacherTeamPage() {
  const session = await requireRoleWithImpersonation(["teacher", "admin", "superadmin"], "teacher");
  const leadId = await getLeadTeacherId(session.user.id);
  if (!leadId) notFound();
  const team = await listLeadTeam(leadId);
  const [rates, availability] = await Promise.all([
    getTeamCloseRates([leadId, ...team.map(m => m.teacher_id)]),
    getTeamAvailability(team.map(m => m.teacher_id)),
  ]);
  const rows = [
    { id: leadId, name: "Tú", r: rates.get(leadId)! },
    ...team.map(m => ({ id: m.teacher_id, name: m.name, r: rates.get(m.teacher_id)! })),
  ];

  return (
    <main className="space-y-4">
      <header>
        <Link href="/profesor" className="text-sm text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400">
          ← Volver al inicio
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-50">Equipo</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Los profes de la academia que acompañas como profe líder. Las notas que escribas
          quedan guardadas en el perfil de cada profe: las ves tú y la academia; el profe no las ve.
          En cada tarjeta tienes su horario semanal; si alguien cambia sus horas te llega un aviso.
        </p>
      </header>

      <CloseRateSummary rows={rows} />

      <TeamList
        members={team}
        rates={Object.fromEntries(team.map(m => [m.teacher_id, rates.get(m.teacher_id)!]))}
        availability={Object.fromEntries(team.map(m => [m.teacher_id, availability.get(m.teacher_id)!]))}
        currentUserId={session.impersonation?.original_user_id ?? session.user.id}
      />
    </main>
  );
}

/** Tasa de cierre por profe vs. objetivo del 30 % (Gelfis 2026-12-02). */
function CloseRateSummary({ rows }: { rows: Array<{ id: string; name: string; r: TeamCloseRate }> }) {
  const sorted = [...rows].sort((a, b) => (b.r.rate ?? -1) - (a.r.rate ?? -1));
  return (
    <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
          Tasa de cierre · objetivo {CLOSE_RATE_GOAL} %
        </h2>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Últimos {CLOSE_RATE_WINDOW_DAYS} días · alumnos que asistieron a la prueba y compraron
        </span>
      </div>
      <ul className="space-y-2.5">
        {sorted.map(({ id, name, r }) => {
          const rate = r.rate;
          const ok = rate != null && rate >= CLOSE_RATE_GOAL;
          const missing = rate == null ? 0 : Math.max(0, Math.ceil((CLOSE_RATE_GOAL / 100) * r.trials) - r.conversions);
          const width = rate == null ? 0 : Math.min(100, (rate / CLOSE_RATE_GOAL) * 100);
          return (
            <li key={id} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium text-slate-900 dark:text-slate-100">{name}</span>
                <span className="tabular-nums text-slate-600 dark:text-slate-300">
                  {rate == null
                    ? <span className="text-slate-400">sin pruebas aún</span>
                    : <>
                        <strong className={ok ? "text-emerald-600 dark:text-emerald-400" : "text-slate-900 dark:text-slate-100"}>{Math.round(rate)} %</strong>
                        <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">{r.conversions} de {r.trials}</span>
                      </>}
                </span>
              </div>
              {rate != null && (
                <>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" aria-hidden>
                    <div className={`h-full rounded-full ${ok ? "bg-emerald-500" : "bg-brand-500"}`} style={{ width: `${width}%` }} />
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {ok ? "En objetivo ✓" : `Faltan ${missing} venta${missing === 1 ? "" : "s"} con estas mismas pruebas para llegar al ${CLOSE_RATE_GOAL} %`}
                  </p>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
