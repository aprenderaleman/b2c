import Link from "next/link";
import { requireRole } from "@/lib/rbac";
import { supabaseAdmin } from "@/lib/supabase";
import { ensureUpcomingSesiones, getClubAdminRows, isClubOn } from "@/lib/club";
import { CLUB_SPLIT_THRESHOLD, CLUB_TEACHER_WEEKS } from "@/lib/club-rules";
import { getClubPayCents } from "@/lib/club-pay";
import { ClubTeacherSelect } from "./ClubTeacherSelect";

export const dynamic = "force-dynamic";
export const metadata = { title: "Club del sábado · Admin" };

/**
 * /admin/club — Club de conversación de los sábados (Gelfis 2026-12-09).
 * Próximas sesiones, alumnos apuntados y profe de cada sábado. Los
 * profes toman sus turnos en /profesor/club; aquí el admin puede
 * asignar o cambiar a mano. El aula se crea cuando hay profe.
 */
export default async function AdminClubPage() {
  await requireRole(["admin", "superadmin"]);
  await ensureUpcomingSesiones(new Date(), CLUB_TEACHER_WEEKS).catch(() => 0);
  const [on, payCents, rows, teachersRes] = await Promise.all([
    isClubOn(),
    getClubPayCents(),
    getClubAdminRows(new Date(), CLUB_TEACHER_WEEKS),
    supabaseAdmin().from("teachers").select("id, users!inner(full_name, email, active)").eq("active", true),
  ]);
  const teachers = ((teachersRes.data ?? []) as Array<{ id: string; users: unknown }>)
    .map(t => {
      const u = (Array.isArray(t.users) ? t.users[0] : t.users) as { full_name: string | null; email: string; active: boolean } | undefined;
      return { id: t.id, name: u?.full_name ?? u?.email ?? "", active: u?.active ?? false };
    })
    .filter(t => t.active && t.name)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  const fmt = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Club de conversación de los sábados</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Clase grupal semanal, sábados a las 16:00 de Berlín. Los alumnos se apuntan desde su inicio; no descuenta de sus clases individuales ni cuenta para la garantía.
          Los profes toman ellos mismos sus sábados en "Club del sábado" y cobran {(payCents / 100).toLocaleString("es-ES")} € por clase. Aquí puedes asignar o cambiar el profe a mano.
        </p>
      </header>

      <div className={`rounded-2xl border p-4 text-sm ${on
        ? "border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-100"
        : "border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-100"}`}>
        {on
          ? "El club está activo: los alumnos ven la tarjeta y pueden apuntarse."
          : "El club está apagado: los alumnos todavía no ven nada. Puedes ir asignando profes; se activa con el interruptor club_sabado."}
      </div>

      <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3">Sábado</th>
              <th className="px-4 py-3">Apuntados</th>
              <th className="px-4 py-3">Profe</th>
              <th className="px-4 py-3">Aula</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.map(r => (
              <tr key={r.id} className="align-top">
                <td className="px-4 py-3 capitalize whitespace-nowrap text-slate-900 dark:text-slate-100">{fmt.format(new Date(r.scheduled_at))}</td>
                <td className="px-4 py-3">
                  <span className={`font-semibold tabular-nums ${r.inscritos > CLUB_SPLIT_THRESHOLD ? "text-amber-700 dark:text-amber-300" : "text-slate-900 dark:text-slate-100"}`}>{r.inscritos}</span>
                  {r.inscritos > CLUB_SPLIT_THRESHOLD && <span className="ml-2 text-xs text-amber-700 dark:text-amber-300">conviene un segundo grupo</span>}
                  {r.alumnos.length > 0 && (
                    <details className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      <summary className="cursor-pointer">Ver nombres</summary>
                      <ul className="mt-1 space-y-0.5">{r.alumnos.map((a, i) => <li key={i}>{a}</li>)}</ul>
                    </details>
                  )}
                </td>
                <td className="px-4 py-3">
                  <ClubTeacherSelect sesionId={r.id} teacherId={r.teacher_id} teachers={teachers} />
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {r.class_id
                    ? <Link href="/admin/clases" className="text-brand-600 dark:text-brand-400 hover:underline">Creada</Link>
                    : <span className="text-slate-400">Cuando haya profe</span>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">No hay sesiones próximas.</td></tr>
            )}
          </tbody>
        </table>
      </section>
    </main>
  );
}
