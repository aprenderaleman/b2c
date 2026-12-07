import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { sendWhatsappText } from "@/lib/whatsapp";
import { sendReactivacion48hEmail } from "@/lib/email/send";
import { reactivacion48hWhatsapp } from "@/lib/email/templates/reactivacion-48h";
import { stashPendingManualWa } from "@/lib/admin-actions";

/**
 * GET/POST /api/cron/post-trial-48h — Gelfis 2026-12-07
 *
 * Mensaje ÚNICO 48 h después de la clase de prueba a quien asistió,
 * recibió el enlace de inscripción y no se inscribió (WhatsApp versión A
 * sin enlace + email con enlace). Solo leads con clase desde ROLLOUT_AT
 * (nada retroactivo).
 *
 * Anti-ban:
 *  - 1 envío por tick (cron cada 30 min), máx. 5 al día de este tipo,
 *    >= 30 min entre envíos, y los topes generales de whatsapp.ts.
 *  - Lunes a viernes, 10:00–19:00 Berlín. Si las 48 h caen fuera, sale
 *    en la siguiente ventana (hasta 96 h después de la clase).
 *  - Se salta si: convertido/perdido, respondió desde la clase, IA en
 *    pausa, o recibió cualquier WhatsApp nuestro en las últimas 12 h.
 *  - Una sola vez por lead: el flag se marca ANTES de enviar; nunca se
 *    reintenta. Si choca con topes, el texto va al panel manual.
 *  - Si WhatsApp está en pausa global, no hace nada (ni marca).
 * Las respuestas llegan como tarea al closer asignado (agent_4).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROLLOUT_AT = "2026-12-07T02:00:00Z";
const KIND = "trial_reactiv_48h";
const DAILY_MAX = 5;
const MIN_GAP_MS = 30 * 60_000;
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");

function authorised(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const bearer = req.headers.get("authorization");
  if (bearer && bearer.toLowerCase().startsWith("bearer ") && bearer.slice(7).trim() === expected) return true;
  return req.headers.get("x-cron-secret") === expected;
}

export async function GET(req: Request)  { return run(req); }
export async function POST(req: Request) { return run(req); }

function berlinWindowOpen(d = new Date()): boolean {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map(p => [p.type, p.value])) as Record<string, string>;
  const h = Number(parts.hour);
  return !["Sat", "Sun"].includes(parts.weekday) && h >= 10 && h < 19;
}

async function run(req: Request): Promise<Response> {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!berlinWindowOpen()) return NextResponse.json({ ok: true, skipped: "outside_window" });

  const sb = supabaseAdmin();
  const { data: cfgRows } = await sb.from("system_config").select("key,value")
    .in("key", ["wa_auto_paused", "whatsapp_disabled"]);
  const cfg = Object.fromEntries((cfgRows ?? []).map(r => [r.key, String(r.value ?? "")]));
  if (cfg.wa_auto_paused === "true" || cfg.whatsapp_disabled === "on") {
    return NextResponse.json({ ok: true, skipped: "wa_paused" });
  }

  const now = Date.now();
  const { data: recent } = await sb.from("wa_delivery_tracking").select("sent_at")
    .eq("kind", KIND).gte("sent_at", new Date(now - 24 * 3600_000).toISOString())
    .order("sent_at", { ascending: false });
  if ((recent?.length ?? 0) >= DAILY_MAX) return NextResponse.json({ ok: true, skipped: "daily_max" });
  if (recent?.[0] && now - Date.parse(recent[0].sent_at) < MIN_GAP_MS) {
    return NextResponse.json({ ok: true, skipped: "min_gap" });
  }

  const from = new Date(Math.max(Date.parse(ROLLOUT_AT), now - 96 * 3600_000)).toISOString();
  const to = new Date(now - 48 * 3600_000).toISOString();
  const { data: cands } = await sb.from("leads")
    .select("id, name, email, whatsapp_normalized, status, meta, trial_attended_at, ai_paused_until")
    .gte("trial_attended_at", from).lte("trial_attended_at", to)
    .order("trial_attended_at", { ascending: true }).limit(30);

  for (const l of cands ?? []) {
    const meta = (l.meta && typeof l.meta === "object") ? l.meta as Record<string, unknown> : {};
    if (!meta.last_offered_pack) continue;                 // no recibió enlace
    if (meta.reactiv_48h_sent_at) continue;                // ya se le envió
    if (["converted", "lost"].includes(String(l.status))) continue;
    if (l.ai_paused_until && Date.parse(l.ai_paused_until) > now) continue;
    if (!l.whatsapp_normalized && !l.email) continue;

    const { data: replied } = await sb.from("lead_timeline").select("id")
      .eq("lead_id", l.id).eq("type", "lead_message_received")
      .gt("timestamp", l.trial_attended_at).limit(1);
    if ((replied?.length ?? 0) > 0) continue;              // lo lleva el closer
    const { data: student } = await sb.from("students").select("id").eq("lead_id", l.id).limit(1);
    if ((student?.length ?? 0) > 0) continue;              // ya es alumno
    const { data: lastWa } = await sb.from("wa_delivery_tracking").select("id")
      .eq("lead_id", l.id).gte("sent_at", new Date(now - 12 * 3600_000).toISOString()).limit(1);
    if ((lastWa?.length ?? 0) > 0) continue;               // le escribimos hace poco

    // Marca única ANTES de enviar: nunca se reintenta.
    await sb.from("leads").update({ meta: { ...meta, reactiv_48h_sent_at: new Date().toISOString() } }).eq("id", l.id);

    const { data: oferta } = await sb.from("ofertas_enviadas").select("id, checkout_url")
      .eq("lead_id", l.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const ctaUrl = (oferta as { checkout_url?: string | null } | null)?.checkout_url
      || (oferta ? `${SITE_URL}/pago/${(oferta as { id: string }).id}` : `https://aprender-aleman.de/inscripciones?ref=${l.id}`);
    const firstName = (l.name || "").split(/\s+/)[0] || "";

    let wa: { ok: boolean; reason?: string } = { ok: false, reason: "no_whatsapp" };
    if (l.whatsapp_normalized) {
      const text = reactivacion48hWhatsapp(firstName);
      wa = await sendWhatsappText(l.whatsapp_normalized, text, { kind: KIND, channel: "setter", leadId: l.id });
      await sb.from("lead_timeline").insert({
        lead_id: l.id, type: wa.ok ? "system_message_sent" : "send_failed", author: "gelfis",
        content: wa.ok ? `💬 Reactivación 48 h enviada a ${l.whatsapp_normalized}` : `💬 Falló la reactivación 48 h: ${wa.reason}`,
        metadata: { kind: KIND, channel: "whatsapp", reason: wa.ok ? undefined : wa.reason },
      });
      if (!wa.ok && /^(setter_daily_cap|night_gate|hourly_cap|daily_cap)/.test(wa.reason ?? "")) {
        await stashPendingManualWa({ sb, leadId: l.id, phone: l.whatsapp_normalized, text, kind: KIND, reason: wa.reason ?? "unknown" }).catch(() => {});
      }
    }
    let emailOk = false;
    if (l.email) {
      const e = await sendReactivacion48hEmail(l.email, { leadName: firstName || l.name || "", ctaUrl });
      emailOk = e.ok;
      await sb.from("lead_timeline").insert({
        lead_id: l.id, type: e.ok ? "system_message_sent" : "send_failed", author: "gelfis",
        content: e.ok ? `📧 Reactivación 48 h enviada por email a ${l.email}` : `📧 Falló el email de reactivación 48 h: ${e.error ?? "unknown"}`,
        metadata: { kind: KIND, channel: "email" },
      });
    }
    return NextResponse.json({ ok: true, lead: l.id, waOk: wa.ok, waReason: wa.ok ? null : wa.reason, emailOk });
  }
  return NextResponse.json({ ok: true, processed: 0 });
}
