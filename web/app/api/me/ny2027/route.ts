import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getImpersonation } from "@/lib/impersonation";
import { nyMarkSeen, nyPopupEnabled, nyStudentContext } from "@/lib/ny2027";

/**
 * GET  /api/me/ny2027  → { show, firstName, teacherName }
 * POST /api/me/ny2027  → marca el popup como visto (una sola vez por estudiante)
 *
 * Nunca se muestra en "Ver como" (impersonación) ni a cuentas inactivas.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function me() {
  const session = await auth();
  const user = session?.user as { id: string; role?: string } | undefined;
  if (!user || user.role !== "student") return null;
  if (await getImpersonation()) return null;
  return nyStudentContext(user.id);
}

export async function GET() {
  const ctx = await me();
  if (!ctx || !ctx.active || ctx.seenAt || !(await nyPopupEnabled())) {
    return NextResponse.json({ show: false });
  }
  return NextResponse.json({ show: true, firstName: ctx.firstName, teacherName: ctx.teacherName });
}

export async function POST() {
  const ctx = await me();
  if (!ctx) return NextResponse.json({ error: "no_student" }, { status: 403 });
  await nyMarkSeen(ctx.studentId);
  return NextResponse.json({ ok: true });
}
