import { NextResponse } from "next/server";
import { recomputeAllGarantias } from "@/lib/garantia-nivel";
import { revisarPausas } from "@/lib/pausas";

export const runtime = "nodejs";
export const maxDuration = 120;

function authorisedCronRequest(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const bearer = req.headers.get("authorization");
  if (bearer && bearer.toLowerCase().startsWith("bearer ")) {
    if (bearer.slice(7).trim() === expected) return true;
  }
  return req.headers.get("x-cron-secret") === expected;
}

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "cron_not_configured" }, { status: 503 });
  }
  if (!authorisedCronRequest(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Pausas primero: es rápido y no depende de SCHULE.
  const avisosPausa = await revisarPausas().catch(e => {
    console.error("[garantia-nivel] revisarPausas:", e);
    return -1;
  });
  const updated = await recomputeAllGarantias();

  return NextResponse.json({ ok: true, students_updated: updated, avisos_pausa: avisosPausa });
}
