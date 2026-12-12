import { NextRequest, NextResponse } from "next/server";
import { internalKeyOk, findStudentByEmail, listSessionsForStudent } from "@/lib/club-schule";

/**
 * GET /api/internal/club/sessions?email=… — próximos sábados del Club
 * para un alumno, llamado por SCHULE (2026-12-12). Mismas reglas que
 * joinClub/leaveClub. Email que no es alumno activo → sessions: [].
 * Auth: X-Internal-Api-Key.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = internalKeyOk(req);
  if (auth !== "ok") return NextResponse.json({ ok: false, error: auth }, { status: auth === "forbidden" ? 403 : 503 });

  const email = req.nextUrl.searchParams.get("email")?.trim().toLowerCase();
  if (!email) return NextResponse.json({ ok: false, error: "email_required" }, { status: 400 });

  const st = await findStudentByEmail(email);
  const sessions = st ? await listSessionsForStudent(st) : [];
  return NextResponse.json({ ok: true, sessions }, { headers: { "Cache-Control": "no-store" } });
}
