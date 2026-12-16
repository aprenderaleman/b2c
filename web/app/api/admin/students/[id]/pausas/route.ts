import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase";
import { hoyBerlin } from "@/lib/pausas";

/**
 * Corregir el registro de pausas de un estudiante (solo admin).
 *   POST   { started_on, ended_on }                        → añadir una pausa ya terminada
 *   PATCH  { pausaId, started_on?, ended_on?, por_academia? }
 *   DELETE { pausaId }
 * Poner en pausa o reactivar se hace cambiando el estado del estudiante.
 */
const Fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Crear = z.object({ started_on: Fecha, ended_on: Fecha });
const Editar = z.object({ pausaId: z.string().uuid(), started_on: Fecha.optional(), ended_on: Fecha.optional(), por_academia: z.boolean().optional() });
const Borrar = z.object({ pausaId: z.string().uuid() });

async function esAdmin(): Promise<boolean> {
  const role = ((await auth())?.user as { role?: string } | undefined)?.role;
  return role === "admin" || role === "superadmin";
}
const mal = (error: string, status = 400) => NextResponse.json({ error }, { status });
const FECHAS_MAL = "Revisa las fechas: el fin no puede ser anterior al inicio ni estar en el futuro.";
const fechasOk = (ini: string, fin: string | null) => ini <= hoyBerlin() && (!fin || (fin >= ini && fin <= hoyBerlin()));

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await esAdmin())) return mal("unauthorized", 401);
  const { id } = await params;
  const b = Crear.safeParse(await req.json().catch(() => null));
  if (!b.success || !fechasOk(b.data.started_on, b.data.ended_on)) return mal(FECHAS_MAL);
  const { error } = await supabaseAdmin().from("student_pausas").insert({ student_id: id, ...b.data, origen: "manual" });
  return error ? mal(error.message, 500) : NextResponse.json({ ok: true });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await esAdmin())) return mal("unauthorized", 401);
  const { id } = await params;
  const b = Editar.safeParse(await req.json().catch(() => null));
  if (!b.success) return mal(FECHAS_MAL);
  const sb = supabaseAdmin();
  const { data: cur } = await sb.from("student_pausas").select("started_on, ended_on").eq("id", b.data.pausaId).eq("student_id", id).maybeSingle();
  if (!cur) return mal("not_found", 404);
  const c = cur as { started_on: string; ended_on: string | null };
  // Una pausa abierta se cierra reactivando al estudiante, no desde aquí.
  if (b.data.ended_on && !c.ended_on) return mal("Para terminar la pausa, cambia el estado del estudiante a Activa.");
  if (!fechasOk(b.data.started_on ?? c.started_on, b.data.ended_on ?? c.ended_on)) return mal(FECHAS_MAL);
  const { pausaId, ...cambios } = b.data;
  const { error } = await sb.from("student_pausas").update({ ...cambios, updated_at: new Date().toISOString() }).eq("id", pausaId).eq("student_id", id);
  return error ? mal(error.message, 500) : NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await esAdmin())) return mal("unauthorized", 401);
  const { id } = await params;
  const b = Borrar.safeParse(await req.json().catch(() => null));
  if (!b.success) return mal("validation_failed");
  const { error } = await supabaseAdmin().from("student_pausas").delete().eq("id", b.data.pausaId).eq("student_id", id);
  return error ? mal(error.message, 500) : NextResponse.json({ ok: true });
}
