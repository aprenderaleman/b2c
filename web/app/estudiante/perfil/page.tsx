import { requireRoleWithImpersonation } from "@/lib/rbac";
import { getStudentByUserId } from "@/lib/academy";
import { getUserIcalToken, icalUrlFor } from "@/lib/user-extras";
import { ChangePasswordCard } from "@/components/account/ChangePasswordCard";
import { PlanSection } from "@/components/student/PlanSection";
import { OpenSchuleButton } from "@/components/entitlements/OpenSchuleButton";
import { OpenHansButton } from "@/components/entitlements/OpenHansButton";
import { getClubUsadas, isClubOn } from "@/lib/club";
import { CLUB_PLAN_DESDE } from "@/lib/club-rules";
import { isClubOnlyStudent } from "@/lib/club-only";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mi perfil · Aprender-Aleman.de" };

/** Perfil del estudiante (Gelfis 2026-10-29): datos de la cuenta +
 *  cambio de contraseña self-service (caso Adrián).
 *  2026-10-30: la tarjeta "Tu plan" se muestra aquí (antes en Hoy) y las
 *  tarjetas de acceso a SCHULE y HANS (las mismas que en Hoy). */
export default async function StudentProfilePage() {
  const session = await requireRoleWithImpersonation(
    ["student", "admin", "superadmin"],
    "student",
  );

  const student = await getStudentByUserId(session.user.id);
  const icalToken = student ? await getUserIcalToken(session.user.id) : null;
  // "Clases totales" solo para quien compró su plan ya con el club incluido;
  // para los alumnos anteriores el club es un plus opcional (Gelfis 2026-12-09).
  const clubOnly = student ? await isClubOnlyStudent(student.id) : false;
  const conClubEnPlan = Boolean(student?.converted_at && student.converted_at >= CLUB_PLAN_DESDE);
  const club = student && conClubEnPlan && (await isClubOn()) ? { usadas: await getClubUsadas(student.id) } : null;

  return (
    <main className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Mi perfil</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {session.user.name} · <code>{session.user.email}</code>
        </p>
      </header>
      {student && clubOnly && (
        <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Tu plan</h2>
          <p className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-50">Plan Club</p>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Club de conversación todos los sábados, SCHULE y Hans. Sin clases privadas. Puedes cancelarlo cuando quieras.
          </p>
        </section>
      )}
      {student && !clubOnly && (
        <PlanSection student={student} icalUrl={icalToken ? icalUrlFor(icalToken) : null} club={club} />
      )}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Tus herramientas</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <OpenSchuleButton />
          <OpenHansButton />
        </div>
      </section>
      <ChangePasswordCard />
    </main>
  );
}
