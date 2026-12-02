import { signOut } from "@/lib/auth";
import { requireRole } from "@/lib/rbac";
import { AppShell } from "@/components/nav/AppShell";
import { ImpersonationBanner } from "@/components/nav/ImpersonationBanner";
import { ImminentClassBannerLoader } from "@/components/classes/ImminentClassBannerLoader";
import { NAV_BY_ROLE } from "@/lib/nav-items";
import { getImpersonation } from "@/lib/impersonation";
import { AsistenteWidget } from "@/components/asistente/AsistenteWidget";
import { asistenteLang, asistenteVisible } from "@/lib/asistente/config";
import { getLeadTeacherId } from "@/lib/lead-team";

export const metadata = { title: "Profesor · Aprender-Aleman.de" };

export default async function TeacherLayout({ children }: { children: React.ReactNode }) {
  const session = await requireRole(["teacher", "admin", "superadmin"]);
  const imp     = await getImpersonation();
  const display = (session.user.name ?? session.user.email ?? "Profesor") as string;

  const effectiveRole = imp?.target_role === "teacher" ? "teacher" :
                        (session.user as { role: "superadmin" | "admin" | "teacher" | "student" }).role;

  // "Equipo" solo para el profe líder (Gelfis 2026-12-02): contacto de
  // los colegas + notas. En "Ver como" se evalúa sobre el profe imitado.
  const effectiveUserId = imp?.target_role === "teacher" ? imp.target_id : session.user.id;
  const isLead = effectiveRole === "teacher" && Boolean(await getLeadTeacherId(effectiveUserId));
  const navItems = isLead
    ? NAV_BY_ROLE.teacher.flatMap(it => it.href === "/profesor/chats"
        ? [it, { label: "Equipo", href: "/profesor/equipo", icon: "users" as const, priority: 3.6 }]
        : [it])
    : NAV_BY_ROLE.teacher;

  const logoutForm = (
    <form action={async () => { "use server"; await signOut({ redirectTo: "/login" }); }}>
      <button type="submit">Cerrar sesión</button>
    </form>
  );

  return (
    <>
      {imp && (
        <ImpersonationBanner
          adminName={imp.admin_name}
          targetName={imp.target_name}
          targetRole={imp.target_role}
        />
      )}
      <ImminentClassBannerLoader />
      <AppShell
        items={navItems}
        role={effectiveRole}
        userDisplayName={display}
        impersonated={Boolean(imp)}
        logoutForm={logoutForm}
      >
        {children}
      </AppShell>
      {/* Asistente IA: solo para la sesión real del rol (no en "Ver como"). */}
      {!imp && session.user.role === "teacher" && asistenteVisible("teacher") && (
        <AsistenteWidget rol="teacher" nombre={display.split(/\s+/)[0] ?? ""} userId={session.user.id} lang={await asistenteLang(session.user.id)} />
      )}
    </>
  );
}
