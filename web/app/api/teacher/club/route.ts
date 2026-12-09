import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { getTeacherByUserId } from "@/lib/academy";
import { resolveEffectiveUser } from "@/lib/impersonation";
import { claimClubSesion, releaseClubSesion } from "@/lib/club";

export const runtime = "nodejs";

/**
 * POST /api/teacher/club — el profe toma o suelta un sábado del Club de
 * conversación. Body: { sesionId, action: "claim" | "release", motivo? }.
 * Para soltar un sábado el motivo es obligatorio (queda en su ficha).
 */
const Body = z.object({ sesionId: z.string().uuid(), action: z.enum(["claim", "release"]), motivo: z.string().max(1000).optional() });

const MENSAJES: Record<string, string> = {
  sesion_no_disponible: "Ese sábado ya no está disponible.",
  sesion_pasada: "Ese sábado ya pasó.",
  ya_tomado: "Otro profe acaba de tomar ese sábado.",
  profe_ocupado: "Ya tienes otra clase a esa hora.",
  profe_no_valido: "Tu perfil de profe no está activo.",
  no_es_tuyo: "Ese sábado no es tuyo.",
  falta_motivo: "Cuéntanos brevemente por qué no puedes dar la clase.",
  fuera_de_plazo: "Faltan menos de 72 horas: para soltar este sábado escríbele a Gelfis.",
};

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const role = (session.user as { role?: string }).role;
  if (role !== "teacher" && role !== "admin" && role !== "superadmin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const eff = await resolveEffectiveUser({
    fallbackUserId: (session.user as { id: string }).id,
    fallbackRole: role as "teacher" | "admin" | "superadmin",
    expectRole: "teacher",
  });
  const me = await getTeacherByUserId(eff.userId);
  if (!me) return NextResponse.json({ error: "no_teacher_profile" }, { status: 404 });

  const r = parsed.data.action === "claim"
    ? await claimClubSesion({ sesionId: parsed.data.sesionId, teacherId: me.id, teacherUserId: eff.userId })
    : await releaseClubSesion({ sesionId: parsed.data.sesionId, teacherId: me.id, motivo: parsed.data.motivo ?? "" });
  if (!r.ok) {
    return NextResponse.json({ error: r.error, message: MENSAJES[r.error] ?? "No se pudo completar. Intenta de nuevo." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
