import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTeacherSession } from "@/lib/teacher-trial-auth";
import { actorFromPanelUser } from "@/lib/contacts";
import { supabaseAdmin } from "@/lib/supabase";
import {
  cerrarSeguimiento, reagendarSeguimiento, cancelarSeguimiento, SEGUIMIENTO_RESULTADOS,
} from "@/lib/seguimientos";

/**
 * PATCH /api/teacher/seguimientos/[id] — marcar hecho (con resultado),
 * cambiar la fecha o cancelar. Solo el dueño del seguimiento o un admin.
 */
export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("done"), resultado: z.enum(SEGUIMIENTO_RESULTADOS), nota: z.string().trim().max(500).optional().nullable() }),
  z.object({ action: z.literal("reschedule"), scheduledAt: z.string().min(10) }),
  z.object({ action: z.literal("cancel") }),
]);

const MSG: Record<string, string> = {
  fecha_invalida:  "La fecha no es válida.",
  fecha_pasada:    "Elige una fecha y hora futuras.",
  fecha_muy_lejos: "Elige una fecha dentro de los próximos 3 meses.",
  ya_cerrado:      "Este seguimiento ya estaba cerrado.",
  not_found:       "No se encontró el seguimiento.",
};

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try { user = await requireTeacherSession(); }
  catch { return NextResponse.json({ error: "unauthorized" }, { status: 401 }); }

  const { id } = await params;
  const sb = supabaseAdmin();
  const { data: seg } = await sb.from("lead_seguimientos").select("id, user_id").eq("id", id).maybeSingle();
  if (!seg) return NextResponse.json({ error: "not_found", message: MSG.not_found }, { status: 404 });
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  if ((seg as { user_id: string }).user_id !== user.id && !isAdmin) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let raw: unknown;
  try { raw = await req.json(); }
  catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const b = parsed.data;
  const res =
    b.action === "done"       ? await cerrarSeguimiento({ id, resultado: b.resultado, nota: b.nota ?? null, actor: await actorFromPanelUser(user) })
    : b.action === "reschedule" ? await reagendarSeguimiento(id, b.scheduledAt)
    : await cancelarSeguimiento(id);
  if (!res.ok) return NextResponse.json({ error: res.error, message: MSG[res.error ?? ""] ?? "No se pudo guardar." }, { status: 400 });
  return NextResponse.json({ ok: true });
}
