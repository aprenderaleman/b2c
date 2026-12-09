import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { assignClubTeacher } from "@/lib/club";

export const runtime = "nodejs";

/** POST /api/admin/club — asigna el profe de una sesión del Club del sábado. */
const Body = z.object({ sesionId: z.string().uuid(), teacherId: z.string().uuid() });

const MENSAJES: Record<string, string> = {
  sesion_no_disponible: "Esa sesión ya no está disponible.",
  sesion_pasada: "Esa sesión ya pasó.",
  profe_no_valido: "Ese profe no está activo.",
  profe_ocupado: "Ese profe ya tiene otra clase a esa hora.",
};

export async function POST(req: Request) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!session?.user || (role !== "admin" && role !== "superadmin")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const r = await assignClubTeacher({ ...parsed.data, adminUserId: (session.user as { id: string }).id });
  if (!r.ok) return NextResponse.json({ error: r.error, message: MENSAJES[r.error] ?? r.error }, { status: 409 });
  return NextResponse.json({ ok: true, classId: r.classId, skipped: r.skipped ?? 0 });
}
