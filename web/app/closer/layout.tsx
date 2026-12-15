import { auth, signOut } from "@/lib/auth";
import { AppShell } from "@/components/nav/AppShell";
import { ImpersonationBanner } from "@/components/nav/ImpersonationBanner";
import { NAV_BY_ROLE } from "@/lib/nav-items";
import { getImpersonation } from "@/lib/impersonation";
import { getAdminCloserAliasId } from "@/lib/closer-alias";

export const metadata = { title: "Closer · Aprender-Aleman.de" };

export default async function CloserLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  const imp = await getImpersonation();

  const isCloser = role === "closer";
  const isAdminImpersonating =
    (role === "admin" || role === "superadmin") && imp?.target_role === "closer";

  // Admin que trabaja como closer sin "Ver como" (Gelfis 2026-12-12).
  const isAdminAlias =
    (role === "admin" || role === "superadmin") && !imp && Boolean(await getAdminCloserAliasId());

  if (!session?.user || (!isCloser && !isAdminImpersonating && !isAdminAlias)) {
    return <>{children}</>;
  }

  // El admin ve el menú del closer sin Chats ni Perfil (usa los suyos) y
  // con un acceso de vuelta a su panel.
  const items = isAdminAlias
    ? [
        { label: "Hoy", href: "/closer/hoy", icon: "clock" as const, priority: 0.4 },
        ...NAV_BY_ROLE.closer.filter(it => it.href !== "/closer/chats" && it.href !== "/closer/perfil"),
        { label: "Volver a Admin", href: "/admin", icon: "home" as const, priority: 9 },
      ]
    : NAV_BY_ROLE.closer;

  const display = isAdminImpersonating
    ? imp!.target_name
    : ((session.user.name ?? session.user.email ?? "Closer") as string);

  const logoutForm = (
    <form action={async () => { "use server"; await signOut({ redirectTo: "/login" }); }}>
      <button type="submit">Cerrar sesion</button>
    </form>
  );

  return (
    <>
      {isAdminImpersonating && (
        <ImpersonationBanner
          adminName={imp!.admin_name}
          targetName={imp!.target_name}
          targetRole={imp!.target_role}
        />
      )}
      <AppShell
        items={items}
        role="closer"
        userDisplayName={display}
        impersonated={isAdminImpersonating}
        logoutForm={logoutForm}
      >
        {children}
      </AppShell>
    </>
  );
}
