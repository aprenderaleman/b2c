import { ClubEntrar } from "./ClubEntrar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Entrando a tu clase · Aprender-Aleman.de" };

/**
 * /club/entrar?t=<token>&c=<classId> — destino del enlace de acceso
 * directo que genera /api/internal/club/sso-link para alumnos de SCHULE
 * (2026-12-12). El token se consume con un POST de NextAuth desde el
 * navegador (proveedor "club-sso"), así las vistas previas de enlaces
 * —que solo hacen GET— no pueden gastarlo.
 */
export default async function ClubEntrarPage({ searchParams }: { searchParams: Promise<{ t?: string; c?: string }> }) {
  const sp = await searchParams;
  const token = typeof sp.t === "string" ? sp.t : "";
  const classId = typeof sp.c === "string" && /^[0-9a-f-]{36}$/i.test(sp.c) ? sp.c : null;
  return <ClubEntrar token={token} classId={classId} />;
}
