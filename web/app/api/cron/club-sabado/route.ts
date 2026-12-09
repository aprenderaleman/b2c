import { NextResponse } from "next/server";
import { runClubCron } from "@/lib/club";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/cron/club-sabado — Club de conversación de los sábados
 * (Gelfis 2026-12-09). Diario a las 15:05 UTC (vercel.json): crea las
 * sesiones que falten, recuerda a los alumnos (solo campana) y avisa al
 * admin de cupo o de sesión sin profe. Con system_config.club_sabado
 * distinto de "on" no hace nada. `?dry=1` no escribe ni avisa.
 */
function authorised(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const bearer = req.headers.get("authorization");
  if (bearer && bearer.toLowerCase().startsWith("bearer ") && bearer.slice(7).trim() === expected) return true;
  return req.headers.get("x-cron-secret") === expected;
}

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "cron_not_configured" }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  const r = await runClubCron({ dryRun: dry });
  return NextResponse.json({ ok: true, dry, ...r });
}
