import Link from "next/link";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { getTeacherByUserId } from "@/lib/academy";
import { ensureUpcomingSesiones, getClubForTeacher } from "@/lib/club";
import { getClubPayCents } from "@/lib/club-pay";
import { CLUB_DURATION_MIN, CLUB_RELEASE_LIMIT_H, CLUB_TEACHER_WEEKS } from "@/lib/club-rules";
import { ClubTurnButton } from "./ClubTurnButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Club del sábado · Profesor" };

/**
 * /profesor/club — turnos del Club de conversación de los sábados
 * (Gelfis 2026-12-09). Cada profe toma los sábados que puede dar; un
 * sábado tomado queda bloqueado para los demás. Sin pasar por admin.
 */
export default async function TeacherClubPage() {
  const session = await requireRoleWithImpersonation(["teacher", "admin", "superadmin"], "teacher");
  const me = await getTeacherByUserId(session.user.id);
  if (!me) {
    return (
      <main>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Club del sábado</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Tu cuenta no tiene un perfil de profesor.</p>
      </main>
    );
  }
  await ensureUpcomingSesiones(new Date(), CLUB_TEACHER_WEEKS).catch(() => 0);
  const [rows, payCents] = await Promise.all([getClubForTeacher(me.id), getClubPayCents()]);
  const pago = (payCents / 100).toLocaleString("es", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const fecha = new Intl.DateTimeFormat("es", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" });
  const hora = new Intl.DateTimeFormat("es", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
  const mios = rows.filter(r => r.estado === "mio").length;

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Club de conversación de los sábados</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Clase grupal de conversación para todos los estudiantes de la academia. Sábados a las 16:00 (hora de Berlín), {CLUB_DURATION_MIN} minutos.
          Se paga <strong>{pago} € por clase</strong>, sin importar cuántos estudiantes asistan.
        </p>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Toma los sábados que puedas dar. Cuando tomas uno, queda bloqueado para los demás profes y aparece en tus clases.
          Puedes soltarlo hasta {CLUB_RELEASE_LIMIT_H} horas antes.
        </p>
      </header>

      <p className="text-sm text-slate-500 dark:text-slate-400">
        {mios === 0 ? "Todavía no tienes ningún sábado." : `Tienes ${mios} ${mios === 1 ? "sábado" : "sábados"} en las próximas ${CLUB_TEACHER_WEEKS} semanas.`}
      </p>

      <ul className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map(r => (
          <li key={r.sesionId} className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <div className="font-semibold capitalize text-slate-900 dark:text-slate-50">
                {fecha.format(new Date(r.scheduledAt))} · <span className="font-mono">{hora.format(new Date(r.scheduledAt))}</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {r.inscritos === 0 ? "Aún sin estudiantes anotados" : `${r.inscritos} ${r.inscritos === 1 ? "estudiante anotado" : "estudiantes anotados"}`}
              </div>
            </div>
            <div className="shrink-0 flex flex-col items-end gap-1">
              {r.estado === "libre" && <ClubTurnButton sesionId={r.sesionId} action="claim" label="Tomar este sábado" />}
              {r.estado === "mio" && (
                <>
                  <span className="inline-flex rounded-full bg-emerald-100 dark:bg-emerald-500/15 px-3 py-1 text-sm font-semibold text-emerald-800 dark:text-emerald-200">✓ Es tuyo</span>
                  {r.classId && <Link href={`/profesor/clases/${r.classId}`} className="text-xs text-brand-700 dark:text-brand-300 hover:underline">Ver la clase →</Link>}
                  {r.chatId && <Link href={`/profesor/chats?chat=${r.chatId}`} className="text-xs text-brand-700 dark:text-brand-300 hover:underline">Abrir chat del grupo →</Link>}
                  {r.canRelease
                    ? <ClubTurnButton sesionId={r.sesionId} action="release" label="Ya no puedo darlo" />
                    : <span className="text-xs text-slate-400">Para soltarlo, escríbele a Gelfis</span>}
                </>
              )}
              {r.estado === "tomado" && (
                <span className="inline-flex rounded-full bg-slate-100 dark:bg-slate-800 px-3 py-1 text-sm text-slate-600 dark:text-slate-300">
                  Tomado{r.teacherName ? ` por ${r.teacherName}` : ""}
                </span>
              )}
            </div>
          </li>
        ))}
        {rows.length === 0 && <li className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">No hay sábados disponibles por ahora.</li>}
      </ul>
    </main>
  );
}
