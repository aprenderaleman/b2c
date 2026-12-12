import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { resolveEffectiveUser } from "@/lib/impersonation";
import { avisosPendientes, confirmarAviso } from "@/lib/avisos-renovacion";

export const runtime = "nodejs";

/**
 * GET  /api/teacher/avisos-renovacion — avisos sin confirmar del profe.
 * POST /api/teacher/avisos-renovacion — { id }: el profe confirma que ya
 * habló con el estudiante. En "Ver como" solo se puede mirar, no confirmar.
 */
async function who() {
  const session = await auth();
  if (!session?.user) return null;
  const role = (session.user as { role?: string }).role;
  if (role !== "teacher" && role !== "admin" && role !== "superadmin") return null;
  return resolveEffectiveUser({
    fallbackUserId: (session.user as { id: string }).id,
    fallbackRole: role as "teacher" | "admin" | "superadmin",
    expectRole: "teacher",
  });
}

export async function GET() {
  const eff = await who();
  if (!eff) return NextResponse.json({ avisos: [] });
  return NextResponse.json({ avisos: await avisosPendientes(eff.userId), soloLectura: Boolean(eff.impersonated) });
}

const Body = z.object({ id: z.string().uuid() });

export async function POST(req: Request) {
  const eff = await who();
  if (!eff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (eff.impersonated) return NextResponse.json({ error: "solo_lectura" }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const ok = await confirmarAviso(parsed.data.id, eff.userId);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "not_found" }, { status: 404 });
}
