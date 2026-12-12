import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { internalKeyOk, findStudentByEmail, createClubSsoToken } from "@/lib/club-schule";

/**
 * POST /api/internal/club/sso-link — enlace de un solo uso (90 s) que
 * inicia la sesión del alumno y lo deja en el aula de esa clase del Club
 * (2026-12-12). Body: { email, sesion_id }.
 *
 * Solo para alumnos creados por SCHULE (conversion_source = 'schule_habla')
 * y apuntados a esa sesión: SCHULE no verifica el email al registrarse,
 * así que este acceso nunca debe abrir la cuenta de un alumno de la
 * academia. Para cualquier otro caso → { ok: false } y SCHULE abre el
 * login normal. Auth: X-Internal-Api-Key.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  email: z.string().trim().toLowerCase().email(),
  sesion_id: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  const auth = internalKeyOk(req);
  if (auth !== "ok") return NextResponse.json({ ok: false, error: auth }, { status: auth === "forbidden" ? 403 : 503 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const st = await findStudentByEmail(parsed.data.email);
  if (!st) return NextResponse.json({ ok: false });
  const r = await createClubSsoToken(st, parsed.data.sesion_id);
  if (!r.ok) return NextResponse.json({ ok: false });

  const base = "https://b2c.aprender-aleman.de";
  const url = `${base}/club/entrar?t=${encodeURIComponent(r.token)}&c=${r.classId}`;
  return NextResponse.json({ ok: true, url }, { headers: { "Cache-Control": "no-store" } });
}
