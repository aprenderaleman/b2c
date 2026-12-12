import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { internalKeyOk, findStudentByEmail } from "@/lib/club-schule";
import { joinClub, leaveClub } from "@/lib/club";

/**
 * POST /api/internal/club/enroll — apuntar / desapuntar desde SCHULE
 * (2026-12-12). Body: { email, sesion_id, action: "join" | "leave" }.
 * Reutiliza joinClub / leaveClub (idempotentes). Rechazos de negocio →
 * 200 { ok: false, error: <código> } para que SCHULE muestre el mensaje.
 * Auth: X-Internal-Api-Key.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().toLowerCase().email(),
  sesion_id: z.string().uuid(),
  action: z.enum(["join", "leave"]),
});

export async function POST(req: NextRequest) {
  const auth = internalKeyOk(req);
  if (auth !== "ok") return NextResponse.json({ ok: false, error: auth }, { status: auth === "forbidden" ? 403 : 503 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  const { email, sesion_id, action } = parsed.data;

  const st = await findStudentByEmail(email);
  if (!st || st.role !== "student") return NextResponse.json({ ok: false, error: "alumno_no_activo" });

  const r = action === "join" ? await joinClub(st.studentId, sesion_id) : await leaveClub(st.studentId, sesion_id);
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error });
  return NextResponse.json({ ok: true, enrolled: action === "join" });
}
