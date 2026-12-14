import { NextResponse } from "next/server";
import { resolveCloserActor } from "@/lib/closer-auth";
import { canWorkLead } from "@/lib/closer-alias";
import { supabaseAdmin } from "@/lib/supabase";
import { processActionResult } from "@/lib/closer-action-flow";

/**
 * POST /api/closer/leads/[id]/no-contesto — "No contestó" en UN clic desde
 * la lista (Gelfis 2026-12-14: la mayoría no contesta). Registra la acción
 * con la hora de este momento y nota estándar; si el lead tiene una tarea
 * vencida, la da por hecha (igual que "Registrar" en la ficha).
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await resolveCloserActor();
  if (!actor) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const closerId = actor.id;
  const { id: leadId } = await params;

  const sb = supabaseAdmin();
  const { data: lead } = await sb.from("leads").select("id, closer_id").eq("id", leadId).single();
  if (!lead) return NextResponse.json({ error: "lead_not_found" }, { status: 404 });
  if (!(await canWorkLead(closerId, lead.closer_id))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  // Tarea vencida más antigua del lead → se completa con este registro.
  const { data: due } = await sb
    .from("tareas_closer")
    .select("id, closer_id")
    .eq("lead_id", leadId)
    .is("fecha_completada", null)
    .lte("fecha_programada", new Date().toISOString())
    .order("fecha_programada", { ascending: true })
    .limit(1)
    .maybeSingle();
  const task = due as { id: string; closer_id: string } | null;
  if (task && task.closer_id !== closerId) {
    await sb.from("tareas_closer").update({ closer_id: closerId }).eq("id", task.id);
  }

  try {
    await processActionResult({
      taskId: task?.id ?? null,
      closerId,
      leadId,
      resultado: "no_contesto",
      nota: "Llamada sin respuesta (registro rápido)",
    });
  } catch (err) {
    console.error("[closer/no-contesto] processActionResult error:", err);
    return NextResponse.json({ error: "process_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, at: new Date().toISOString() });
}
