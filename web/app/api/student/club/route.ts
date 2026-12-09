import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { getStudentByUserId } from "@/lib/academy";
import { resolveEffectiveUser } from "@/lib/impersonation";
import { joinClub, leaveClub } from "@/lib/club";

export const runtime = "nodejs";

/**
 * POST /api/student/club — "Me apunto" / "Ya no puedo ir" al Club de
 * conversación del sábado. Body: { sesionId, action: "join" | "leave" }.
 */
const Body = z.object({
  sesionId: z.string().uuid(),
  action: z.enum(["join", "leave"]),
});

const MENSAJES: Record<string, string> = {
  club_off: "El Club de conversación aún no está disponible.",
  sesion_no_disponible: "Esta clase ya no está disponible.",
  ya_empezo: "La clase ya empezó.",
  sin_profe: "Este sábado todavía no tiene profe confirmado.",
  alumno_no_activo: "Tu plan no está activo. Escríbenos por Mensajes.",
  clase_solapada: "Ya tienes otra clase con ese profe a la misma hora.",
  fuera_de_plazo: "Ya pasó el plazo para cancelar tu asistencia (viernes a las 18:00).",
};

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const role = (session.user as { role?: string }).role;
  if (role !== "student" && role !== "admin" && role !== "superadmin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const eff = await resolveEffectiveUser({
    fallbackUserId: (session.user as { id: string }).id,
    fallbackRole: role as "student" | "admin" | "superadmin",
    expectRole: "student",
  });
  const student = await getStudentByUserId(eff.userId);
  if (!student) return NextResponse.json({ error: "no_student_profile" }, { status: 404 });

  const r = parsed.data.action === "join"
    ? await joinClub(student.id, parsed.data.sesionId)
    : await leaveClub(student.id, parsed.data.sesionId);
  if (!r.ok) {
    return NextResponse.json({ error: r.error, message: MENSAJES[r.error] ?? "No se pudo completar. Intenta de nuevo." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
