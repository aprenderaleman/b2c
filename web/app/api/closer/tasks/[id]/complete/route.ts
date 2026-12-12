import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveCloserActor } from "@/lib/closer-auth";
import { supabaseAdmin } from "@/lib/supabase";
import { processActionResult, parseOccurredAt } from "@/lib/closer-action-flow";
import { canWorkLead } from "@/lib/closer-alias";

// Nota obligatoria ≥5 chars (CRM Closer F1): la comisión depende del
// contacto registrado, así que cada acción deja constancia verificable.
const Body = z.object({
  resultado: z.enum(["contactado", "no_contesto", "buzon", "no_interesado", "reagendado", "venta"]),
  notas: z.string().max(1000),
  objectionChip: z.enum(["precio", "pensarlo", "pareja", "tiempo", "otra"]).optional(),
  motivoNoInteresado: z.string().max(500).optional(),
  occurredAt: z.string().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await resolveCloserActor();
  if (!actor) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const closerId = actor.id;
  const { id: taskId } = await params;

  let rawBody: unknown;
  try { rawBody = await req.json(); }
  catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }

  const parsed = Body.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed", details: parsed.error.flatten() }, { status: 400 });
  }
  if (parsed.data.notas.trim().length < 5) {
    return NextResponse.json({ error: "nota_required" }, { status: 400 });
  }
  const occurred = parseOccurredAt(parsed.data.occurredAt);
  if ("error" in occurred) {
    return NextResponse.json({ error: occurred.error }, { status: 400 });
  }

  const sb = supabaseAdmin();
  const { data: task } = await sb
    .from("tareas_closer")
    .select("lead_id, closer_id")
    .eq("id", taskId)
    .single();

  if (!task) {
    return NextResponse.json({ error: "task_not_found" }, { status: 404 });
  }

  const leadId = (task as { lead_id: string }).lead_id;

  // La autoridad es el LEAD, no la tarea: al reasignar un lead (baja de
  // un closer, backlog) sus tareas viejas quedaban a nombre del closer
  // anterior y el nuevo recibía 'forbidden' (caso Iván/Gisela 2026-11-28).
  // Si el lead es suyo, adopta la tarea.
  if ((task as { closer_id: string }).closer_id !== closerId) {
    const { data: leadRow } = await sb
      .from("leads")
      .select("closer_id")
      .eq("id", leadId)
      .maybeSingle();
    const leadCloserId = (leadRow as { closer_id: string | null } | null)?.closer_id ?? null;
    if (!(await canWorkLead(closerId, leadCloserId))) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    // Solo adopta la tarea si el lead es suyo; en cartera compartida la
    // tarea sigue a nombre del dueño del lead.
    if (leadCloserId === closerId) {
      await sb.from("tareas_closer").update({ closer_id: closerId }).eq("id", taskId);
    }
  }

  try {
    await processActionResult({
      taskId,
      closerId,
      leadId,
      resultado: parsed.data.resultado,
      objectionChip: parsed.data.objectionChip ?? null,
      motivoNoInteresado: parsed.data.motivoNoInteresado ?? null,
      nota: parsed.data.notas.trim(),
      occurredAt: occurred.iso,
    });
  } catch (err) {
    console.error("[closer/tasks/complete] processActionResult error:", err);
    return NextResponse.json({ error: "process_failed" }, { status: 500 });
  }

  const { count } = await sb
    .from("tareas_closer")
    .select("id", { count: "exact", head: true })
    .eq("lead_id", leadId)
    .is("fecha_completada", null);

  return NextResponse.json({ ok: true, remainingTasks: count ?? 0 });
}
