import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTeacherSession, assertTeacherOwnsTrialLead } from "@/lib/teacher-trial-auth";
import { actorFromPanelUser } from "@/lib/contacts";
import { crearSeguimiento } from "@/lib/seguimientos";

/**
 * POST /api/teacher/leads/[leadId]/seguimientos — agenda un seguimiento
 * con el lead (Gelfis 2026-12-31). Profes (sobre sus leads de trial) y
 * admins. El seguimiento es de quien lo agenda.
 */
export const runtime = "nodejs";

const Body = z.object({
  scheduledAt: z.string().min(10),
  note:        z.string().trim().max(300).optional().nullable(),
});

const MSG: Record<string, string> = {
  fecha_invalida:  "La fecha no es válida.",
  fecha_pasada:    "Elige una fecha y hora futuras.",
  fecha_muy_lejos: "Elige una fecha dentro de los próximos 3 meses.",
  lead_not_found:  "No se encontró el lead.",
  db_error:        "No se pudo guardar. Inténtalo de nuevo.",
};

export async function POST(req: Request, { params }: { params: Promise<{ leadId: string }> }) {
  let user;
  try { user = await requireTeacherSession(); }
  catch { return NextResponse.json({ error: "unauthorized" }, { status: 401 }); }

  const { leadId } = await params;
  try { await assertTeacherOwnsTrialLead(user.id, leadId, user.role); }
  catch { return NextResponse.json({ error: "forbidden" }, { status: 403 }); }

  let raw: unknown;
  try { raw = await req.json(); }
  catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed", message: "Revisa la fecha y la nota." }, { status: 400 });

  const actor = await actorFromPanelUser(user);
  const res = await crearSeguimiento({
    leadId, userId: user.id, scheduledAt: parsed.data.scheduledAt, note: parsed.data.note ?? null, actor,
  });
  if (!res.ok) return NextResponse.json({ error: res.error, message: MSG[res.error] ?? "No se pudo guardar." }, { status: 400 });
  return NextResponse.json({ ok: true, id: res.id });
}
