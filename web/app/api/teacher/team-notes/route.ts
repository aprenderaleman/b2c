import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { getLeadTeacherId, isLeadTeamMember, createLeadTeamNote, deleteLeadTeamNote } from "@/lib/lead-team";

/**
 * Notas del profe líder sobre sus colegas (Gelfis 2026-12-02).
 *   POST   { teacherId, content } → crea nota (autor = el líder)
 *   DELETE { noteId }             → borra una nota propia
 * En "Ver como" es de solo lectura: la nota quedaría a nombre del líder.
 */
export const runtime = "nodejs";

async function guard() {
  let session;
  try { session = await requireRoleWithImpersonation(["teacher", "admin", "superadmin"], "teacher"); }
  catch { return { error: NextResponse.json({ error: "unauthorized" }, { status: 401 }) }; }
  if (session.impersonation) return { error: NextResponse.json({ error: "read_only_impersonation" }, { status: 403 }) };
  const leadId = await getLeadTeacherId(session.user.id);
  if (!leadId) return { error: NextResponse.json({ error: "not_lead_teacher" }, { status: 403 }) };
  return { userId: session.user.id, leadId };
}

const Post = z.object({ teacherId: z.string().uuid(), content: z.string().trim().min(1).max(5000) });
const Del  = z.object({ noteId: z.string().uuid() });

export async function POST(req: Request) {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = Post.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  if (!(await isLeadTeamMember(g.leadId, parsed.data.teacherId))) {
    return NextResponse.json({ error: "not_a_colleague" }, { status: 404 });
  }
  try {
    const note = await createLeadTeamNote(g.userId, parsed.data.teacherId, parsed.data.content);
    return NextResponse.json({ ok: true, note });
  } catch (e) {
    return NextResponse.json({ error: "create_failed", message: e instanceof Error ? e.message : "unknown" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = Del.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const r = await deleteLeadTeamNote(g.userId, parsed.data.noteId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.error === "forbidden" ? 403 : 404 });
  return NextResponse.json({ ok: true });
}
