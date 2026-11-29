import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { evolutionHeaders } from "@/lib/evolution-api";
import { createAdminNotification } from "@/lib/admin-notifications";

/**
 * GET/POST /api/cron/wa-v2-cutover — cutover F4 automático (Gelfis 2026-11-29)
 *
 * Gelfis no estará disponible a la hora del cambio, así que el corte a
 * Evolution v2 lo hace este cron, UNA sola vez, y solo si:
 *   1. system_config.wa_v2_cutover_at está fijado y ya pasó (armado).
 *   2. No se hizo antes (wa_v2_cutover_done_at vacío).
 *   3. Canarios de las últimas 48 h: >= 6 y >= 95 % con DELIVERY_ACK.
 *   4. El último canario (< 5 h) tiene DELIVERY_ACK.
 *   5. La instancia v6b está "open".
 * Si algo falla: no corta, deja el motivo en wa_v2_cutover_blocked y
 * avisa al admin. Todo sigue en pausa (panel manual), sin envíos.
 *
 * Tras el corte, el mismo cron hace de FRENO durante 7 días: si en las
 * últimas 2 h hay >= 3 envíos a leads sin DELIVERY_ACK tras 10 min y son
 * > 30 % de los envíos, vuelve a pausar (wa_auto_paused=true) y avisa.
 * Nunca reenvía nada.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const V2_PUBLIC = "https://evolution2.aprender-aleman.de";
// Los agentes Python del VPS no alcanzan la URL pública (hairpin roto).
const V2_INTERNAL = "http://evolution2_api:8080";
const V2_INSTANCE = "Aprender-Aleman-v6b";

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
  const { data: rows } = await sb.from("system_config").select("key,value")
    .in("key", ["wa_v2_cutover_at", "wa_v2_cutover_done_at", "wa_v2_cutover_blocked", "wa_auto_paused"]);
  const cfg = Object.fromEntries((rows ?? []).map(r => [r.key, String(r.value ?? "")])) as Record<string, string>;
  const now = Date.now();

  if (cfg.wa_v2_cutover_done_at) return brake(sb, cfg, now);

  const at = Date.parse(cfg.wa_v2_cutover_at ?? "");
  if (!Number.isFinite(at)) return NextResponse.json({ ok: true, skipped: "not_armed" });
  if (now < at) return NextResponse.json({ ok: true, skipped: "not_yet", at: cfg.wa_v2_cutover_at });

  // ── Precondiciones ────────────────────────────────────────────
  const problems: string[] = [];
  const since48 = new Date(now - 48 * 3600_000).toISOString();
  const tenMinAgo = new Date(now - 10 * 60_000).toISOString();
  const { data: canaries } = await sb.from("wa_delivery_tracking")
    .select("sent_at, delivered_at").eq("kind", "f3_canary")
    .gte("sent_at", since48).lt("sent_at", tenMinAgo).order("sent_at", { ascending: false });
  const total = canaries?.length ?? 0;
  const delivered = (canaries ?? []).filter(c => c.delivered_at).length;
  if (total < 6) problems.push(`solo ${total} canarios en 48 h (mínimo 6)`);
  else if (delivered / total < 0.95) problems.push(`canarios entregados ${delivered}/${total} (< 95 %)`);
  const last = canaries?.[0];
  if (!last || now - Date.parse(last.sent_at) > 5 * 3600_000) problems.push("ningún canario en las últimas 5 h");
  else if (!last.delivered_at) problems.push("el último canario no tiene DELIVERY_ACK");

  const key = process.env.EVOLUTION_API_KEY;
  let state = "unknown";
  try {
    const res = await fetch(`${V2_PUBLIC}/instance/connectionState/${V2_INSTANCE}`, {
      headers: evolutionHeaders(key ?? ""), signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { instance?: { state?: string } };
    state = body.instance?.state ?? `http_${res.status}`;
  } catch (e) { state = e instanceof Error ? e.message : "fetch_failed"; }
  if (state !== "open") problems.push(`instancia v6b en estado "${state}"`);

  if (problems.length) {
    const reason = problems.join("; ");
    if (reason !== cfg.wa_v2_cutover_blocked) {
      await sb.from("system_config").upsert({ key: "wa_v2_cutover_blocked", value: reason });
      await createAdminNotification({
        type: "wa_v2_cutover_blocked", severity: "warning",
        title: "⏸️ Cutover a Evolution v2 aplazado (WhatsApp sigue en pausa)",
        body: `${reason}\nSe reintenta cada 15 min. Los mensajes siguen en el panel manual.`,
        action_url: "/admin/system", metadata: { problems, total, delivered, state }, dedupeHours: 2,
      }).catch(() => null);
    }
    return NextResponse.json({ ok: false, blocked: problems });
  }

  // ── Corte (solo configuración; sin redeploy) ──────────────────
  const nowIso = new Date().toISOString();
  const updates: Array<{ key: string; value: string }> = [
    { key: "evolution_api_url", value: V2_PUBLIC },
    { key: "evolution_api_url_internal", value: V2_INTERNAL },
    { key: "evolution_api_version", value: "2" },
    { key: "active_whatsapp_instance", value: V2_INSTANCE },
    { key: "wa_setter_instance", value: V2_INSTANCE },
    // Volumen normal del V6 antes de la pausa: 8–33/día (media ~18).
    { key: "wa_setter_daily_cap", value: "20" },
    { key: "wa_daily_send_cap", value: "20" },
    { key: "wa_hourly_send_cap", value: "4" },
    { key: "stiv_inbound_autoreply", value: "off" },
    { key: "whatsapp_disabled", value: "off" },
    { key: "wa_auto_paused", value: "false" },
    { key: "wa_v2_cutover_done_at", value: nowIso },
    { key: "wa_v2_cutover_blocked", value: "" },
  ];
  const { error } = await sb.from("system_config").upsert(updates);
  if (error) {
    await sb.from("system_config").upsert({ key: "wa_auto_paused", value: "true" });
    await createAdminNotification({
      type: "wa_v2_cutover_failed", severity: "critical",
      title: "❌ Cutover a v2 falló al escribir la configuración — pausa reforzada",
      body: error.message, action_url: "/admin/system", dedupeHours: false,
    }).catch(() => null);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  await createAdminNotification({
    type: "wa_v2_cutover_done", severity: "info",
    title: "✅ WhatsApp reactivado por Evolution v2",
    body: `Canarios ${delivered}/${total} entregados; v6b open. Topes: 20/día, 4/hora. Stiv sin respuestas automáticas. Freno automático activo 7 días.`,
    action_url: "/admin/system", dedupeHours: false,
  }).catch(() => null);
  return NextResponse.json({ ok: true, cutover: nowIso, canaries: { total, delivered } });
}

/** Freno post-corte: si las entregas reales fallan, vuelve a pausar. */
async function brake(sb: ReturnType<typeof supabaseAdmin>, cfg: Record<string, string>, now: number): Promise<Response> {
  const doneAt = Date.parse(cfg.wa_v2_cutover_done_at);
  if (!Number.isFinite(doneAt) || now - doneAt > 7 * 86400_000) return NextResponse.json({ ok: true, skipped: "brake_expired" });
  if (cfg.wa_auto_paused === "true") return NextResponse.json({ ok: true, skipped: "already_paused" });
  const since = new Date(Math.max(doneAt, now - 2 * 3600_000)).toISOString();
  const tenMinAgo = new Date(now - 10 * 60_000).toISOString();
  const { data: sends } = await sb.from("wa_delivery_tracking")
    .select("wa_message_id, phone_e164, kind, delivered_at")
    .gte("sent_at", since).lt("sent_at", tenMinAgo)
    .not("kind", "in", "(untracked,f3_canary,f3_test)");
  const total = sends?.length ?? 0;
  const undelivered = (sends ?? []).filter(s => !s.delivered_at);
  if (undelivered.length >= 3 && undelivered.length / total > 0.3) {
    await sb.from("system_config").upsert({ key: "wa_auto_paused", value: "true" });
    await createAdminNotification({
      type: "wa_v2_brake", severity: "critical",
      title: `🛑 WhatsApp pausado: ${undelivered.length}/${total} envíos sin entregar en 2 h`,
      body: undelivered.map(s => `${s.phone_e164} · ${s.kind}`).join("\n") + "\nNada se reenvía. Revisar antes de quitar la pausa.",
      action_url: "/admin/system", metadata: { undelivered, total }, dedupeHours: false,
    }).catch(() => null);
    return NextResponse.json({ ok: false, braked: true, total, undelivered: undelivered.length });
  }
  return NextResponse.json({ ok: true, brake: "ok", total, undelivered: undelivered.length });
}
