import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase";
import { GUION_KEY, GUION_MAX } from "@/lib/closer-guion";

/**
 * PUT /api/closer/guion — guarda el guion de llamada (solo admin).
 * Body: { texto: string } o { restaurar: true } para volver al original.
 */
export async function PUT(req: Request) {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (role !== "admin" && role !== "superadmin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  let body: { texto?: unknown; restaurar?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "invalid_body" }, { status: 400 }); }

  const sb = supabaseAdmin();
  if (body.restaurar === true) {
    const { error } = await sb.from("system_config").delete().eq("key", GUION_KEY);
    if (error) return NextResponse.json({ error: "save_failed" }, { status: 500 });
    return NextResponse.json({ ok: true, restaurado: true });
  }

  const texto = typeof body.texto === "string" ? body.texto.replace(/\r\n/g, "\n") : "";
  if (!texto.trim()) return NextResponse.json({ error: "empty" }, { status: 400 });
  if (texto.length > GUION_MAX) return NextResponse.json({ error: "too_long" }, { status: 400 });

  const { error } = await sb.from("system_config")
    .upsert({ key: GUION_KEY, value: texto, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: "save_failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
