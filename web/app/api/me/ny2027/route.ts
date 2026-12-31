import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getImpersonation } from "@/lib/impersonation";
import {
  nyMarkSeen, nyMarkSeenTeacher, nyPopupEnabled, nyStudentContext, nyTeacherContext,
} from "@/lib/ny2027";

/**
 * GET  /api/me/ny2027  → { show, audience, firstName, teacherName? }
 * POST /api/me/ny2027  → marca el popup como visto (una sola vez)
 *
 * Estudiantes y profes; cada grupo con su propio interruptor. Nunca en
 * "Ver como" (impersonación) ni para cuentas inactivas.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function me(): Promise<{ id: string; role: string } | null> {
  const session = await auth();
  const user = session?.user as { id: string; role?: string } | undefined;
  if (!user?.role || (user.role !== "student" && user.role !== "teacher")) return null;
  if (await getImpersonation()) return null;
  return { id: user.id, role: user.role };
}

export async function GET() {
  const u = await me();
  if (!u) return NextResponse.json({ show: false });

  if (u.role === "teacher") {
    const ctx = await nyTeacherContext(u.id);
    if (!ctx || !ctx.active || ctx.seenAt || !(await nyPopupEnabled("teacher"))) {
      return NextResponse.json({ show: false });
    }
    return NextResponse.json({ show: true, audience: "teacher", firstName: ctx.firstName });
  }

  const ctx = await nyStudentContext(u.id);
  if (!ctx || !ctx.active || ctx.seenAt || !(await nyPopupEnabled("student"))) {
    return NextResponse.json({ show: false });
  }
  return NextResponse.json({ show: true, audience: "student", firstName: ctx.firstName, teacherName: ctx.teacherName });
}

export async function POST() {
  const u = await me();
  if (!u) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (u.role === "teacher") {
    const ctx = await nyTeacherContext(u.id);
    if (ctx) await nyMarkSeenTeacher(ctx.teacherId);
  } else {
    const ctx = await nyStudentContext(u.id);
    if (ctx) await nyMarkSeen(ctx.studentId);
  }
  return NextResponse.json({ ok: true });
}
