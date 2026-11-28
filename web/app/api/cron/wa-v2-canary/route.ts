import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { buildSendTextBody, evolutionHeaders } from "@/lib/evolution-api";
import { createAdminNotification } from "@/lib/admin-notifications";

/**
 * GET/POST /api/cron/wa-v2-canary — matriz F3 (Gelfis 2026-11-28)
 *
 * Mientras dure la prueba de Evolution v2, envía un mensaje corto a los
 * números de CONTROL del equipo (nunca leads) y comprueba que los
 * envíos anteriores recibieron DELIVERY_ACK en < 10 min. Si alguno no,
 * crea una notificación admin (sin reenviar nada).
 *
 * Config (system_config):
 *   wa_v2_canary_enabled  "true" para activar (default: apagado)
 *   wa_v2_canary_numbers  CSV E.164 de receptores del equipo
 *   wa_v2_canary_base     https://evolution2.aprender-aleman.de
 *   wa_v2_canary_instance Aprender-Aleman-v6b
 *
 * Va directo a Evolution v2 (NO pasa por lib/whatsapp.ts): la pausa
 * global sigue aplicando a todo lo demás. Schedule: 4x/día diurno.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorised(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const bearer = req.headers.get("authorization");
  if (bearer && bearer.toLowerCase().startsWith("bearer ") && bearer.slice(7).trim() === expected) return true;
  return req.headers.get("x-cron-secret") === expected;
}

export async function GET(req: Request)  { return run(req); }
export async function POST(req: Request) { return run(req); }

async function run(req: Request): Promise<Response> {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = supabaseAdmin();
  const { data: cfgRows } = await sb.from("system_config").select("key,value")
    .in("key", ["wa_v2_canary_enabled", "wa_v2_canary_numbers", "wa_v2_canary_base", "wa_v2_canary_instance"]);
  const cfg = Object.fromEntries((cfgRows ?? []).map(r => [r.key, String(r.value ?? "")])) as Record<string, string>;
  if (cfg.wa_v2_canary_enabled !== "true") return NextResponse.json({ ok: true, skipped: "disabled" });

  const numbers = (cfg.wa_v2_canary_numbers ?? "").split(",").map(s => s.replace(/\D/g, "")).filter(s => s.length >= 8);
  const base = (cfg.wa_v2_canary_base ?? "").replace(/\/$/, "");
  const instance = cfg.wa_v2_canary_instance ?? "";
  const key = process.env.EVOLUTION_API_KEY;
  if (!numbers.length || !/^https:\/\/[a-z0-9.-]+\.aprender-aleman\.de$/.test(base) || !instance || !key) {
    return NextResponse.json({ ok: false, error: "canary_misconfigured" }, { status: 400 });
  }

  // 1) Auditoría de envíos canario previos: sin DELIVERY_ACK tras 10 min.
  const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: stale } = await sb.from("wa_delivery_tracking")
    .select("wa_message_id, phone_e164, sent_at, last_status")
    .eq("kind", "f3_canary").is("delivered_at", null).lt("sent_at", tenMinAgo).is("failed_at", null);
  if (stale && stale.length) {
    for (const s of stale) {
      await sb.from("wa_delivery_tracking").update({ stuck_at: new Date().toISOString() }).eq("wa_message_id", s.wa_message_id);
    }
    await createAdminNotification({
      type: "wa_v2_canary_undelivered",
      severity: "warning",
      title: `⚠️ Canario v2: ${stale.length} mensaje(s) sin DELIVERY_ACK en 10 min`,
      body: stale.map(s => `${s.phone_e164} · ${s.last_status} · ${s.sent_at}`).join("\n"),
      action_url: "/admin/system",
      metadata: { stale },
      dedupeHours: 4,
    }).catch(() => null);
  }

  // 2) Envío canario a cada receptor (espaciado 20 s).
  const hour = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const sent: Array<{ to: string; id: string | null; http: number }> = [];
  for (const [i, digits] of numbers.entries()) {
    if (i > 0) await new Promise(r => setTimeout(r, 20_000));
    const text = `Canario Evolution v2 · ${hour} Berlín. Mensaje automático de prueba, no requiere respuesta.`;
    let http = 0; let id: string | null = null;
    try {
      const res = await fetch(`${base}/message/sendText/${encodeURIComponent(instance)}`, {
        method: "POST", headers: evolutionHeaders(key),
        body: JSON.stringify(buildSendTextBody(2, digits, text)), signal: AbortSignal.timeout(30_000),
      });
      http = res.status;
      const body = (await res.json().catch(() => ({}))) as { key?: { id?: string } };
      id = body.key?.id ?? null;
    } catch { http = -1; }
    sent.push({ to: `+${digits}`, id, http });
    if (id) {
      // Upsert: el webhook de acks puede haber creado ya la fila (untracked).
      await sb.from("wa_delivery_tracking").upsert({
        wa_message_id: id, phone_e164: `+${digits}`, instance, kind: "f3_canary",
        text_preview: text, original_text: text, context: { channel: "f3_canary", evolution_version: 2 },
      }, { onConflict: "wa_message_id", ignoreDuplicates: true });
      await sb.from("wa_delivery_tracking").update({ kind: "f3_canary" }).eq("wa_message_id", id).eq("kind", "untracked");
    }
  }
  return NextResponse.json({ ok: true, stale: stale?.length ?? 0, sent });
}
