import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { getLeadTeacherId, listLeadTeam } from "@/lib/lead-team";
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

  return (
    <main className="space-y-4">
      <header>
        <Link href="/profesor" className="text-sm text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400">
          ← Volver al inicio
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-50">Equipo</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Los profes de la academia que acompañas como profe líder. Las notas que escribas
          las ves tú y la academia; el profe no las ve.
        </p>
      </header>

      <TeamList
        members={team}
        currentUserId={session.user.id}
        readOnly={Boolean(session.impersonation)}
      />
    </main>
  );
}
