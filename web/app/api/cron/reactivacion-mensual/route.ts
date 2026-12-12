import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { sendWhatsappText } from "@/lib/whatsapp";
import { stashPendingManualWa } from "@/lib/admin-actions";
import { REACTIV_MENSUAL_KIND as KIND, mesBerlin, reactivMensualWhatsapp } from "@/lib/reactivacion-mensual";

/**
 * GET/POST /api/cron/reactivacion-mensual — Gelfis 2026-12-12
 *
 * Una vez al mes, WhatsApp (copy A, sin enlace) a los leads que asistieron
 * a la clase de prueba en los últimos 30 días y no se inscribieron.
 * Primer envío: enero 2027 (lunes 4, martes 5 y miércoles 6).
 *
 * Anti-ban:
 *  - Solo el PRIMER lunes, martes y miércoles del mes (días 1–7), de
 *    10:00 a 19:00 Berlín. Los envíos se reparten entre esos 3 días:
 *    cuota diaria = pendientes / días que quedan (máx. 15 al día).
 *  - 1 envío por tick (cron cada 30 min), >= 30 min entre envíos, y los
 *    topes generales de whatsapp.ts.
 *  - Se salta si: convertido/perdido/alumno, respondió desde la clase, IA
 *    en pausa, o recibió algún WhatsApp nuestro (auto o manual
 *    registrado) en los últimos 7 días.
 *  - Una vez por lead y mes: el flag se marca ANTES de enviar; nunca se
 *    reintenta. Si choca con topes, el texto va al panel manual.
 *  - Si WhatsApp está en pausa global, no hace nada.
 * Las respuestas llegan como tarea al closer asignado (agent_4).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAILY_MAX = 15;
const MIN_GAP_MS = 30 * 60_000;
const DAY_MS = 24 * 3600_000;

function authorised(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const bearer = req.headers.get("authorization");
  if (bearer && bearer.toLowerCase().startsWith("bearer ") && bearer.slice(7).trim() === expected) return true;
  return req.headers.get("x-cron-secret") === expected;
}

export async function GET(req: Request)  { return run(req); }
export async function POST(req: Request) { return run(req); }

function berlinParts(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map(x => [x.type, x.value])) as Record<string, string>;
  return { weekday: p.weekday, day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute) };
}
const SEND_DAYS = ["Mon", "Tue", "Wed"];

/** Días de envío que quedan este mes contando hoy (primer lun/mar/mié). */
function remainingSendDays(now: Date): number {
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const p = berlinParts(new Date(now.getTime() + i * DAY_MS));
    if (p.day > 7 || p.day < berlinParts(now).day) break;
    if (SEND_DAYS.includes(p.weekday)) n++;
  }
  return Math.max(1, n);
}

async function run(req: Request): Promise<Response> {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const nowD = new Date();
  const bp = berlinParts(nowD);
  if (bp.day > 7 || !SEND_DAYS.includes(bp.weekday) || bp.hour < 10 || bp.hour >= 19) {
    return NextResponse.json({ ok: true, skipped: "outside_window" });
  }

  const sb = supabaseAdmin();
  const { data: cfgRows } = await sb.from("system_config").select("key,value")
    .in("key", ["wa_auto_paused", "whatsapp_disabled"]);
  const cfg = Object.fromEntries((cfgRows ?? []).map(r => [r.key, String(r.value ?? "")]));
  if (cfg.wa_auto_paused === "true" || cfg.whatsapp_disabled === "on") {
    return NextResponse.json({ ok: true, skipped: "wa_paused" });
  }

  const now = nowD.getTime();
  const mes = mesBerlin(nowD);
  const startOfBerlinDay = now - (bp.hour * 60 + bp.minute) * 60_000;
  const { data: today } = await sb.from("wa_delivery_tracking").select("sent_at")
    .eq("kind", KIND).gte("sent_at", new Date(startOfBerlinDay).toISOString())
    .order("sent_at", { ascending: false });
  const sentToday = today?.length ?? 0;
  if (today?.[0] && now - Date.parse(today[0].sent_at) < MIN_GAP_MS) {
    return NextResponse.json({ ok: true, skipped: "min_gap" });
  }

  const { data: cands } = await sb.from("leads")
    .select("id, name, email, whatsapp_normalized, status, meta, trial_attended_at, ai_paused_until")
    .gte("trial_attended_at", new Date(now - 30 * DAY_MS).toISOString())
    .not("whatsapp_normalized", "is", null)
    .order("trial_attended_at", { ascending: false }).limit(200);

  // Exalumnos aunque el lead no esté enlazado (email / teléfono).
  const { data: su } = await sb.from("users").select("email, phone").eq("role", "student");
  const sEmails = new Set((su ?? []).map(u => String(u.email ?? "").toLowerCase()).filter(Boolean));
  const sPhones = new Set((su ?? []).map(u => String(u.phone ?? "").replace(/\D/g, "")).filter(Boolean));
  const since7d = new Date(now - 7 * DAY_MS).toISOString();

  const eligible: NonNullable<typeof cands> = [];
  for (const l of cands ?? []) {
    const meta = (l.meta && typeof l.meta === "object") ? l.meta as Record<string, unknown> : {};
    if (meta.reactiv_mensual_mes === mes.tag) continue;    // ya este mes
    if (["converted", "lost"].includes(String(l.status))) continue;
    if (l.ai_paused_until && Date.parse(l.ai_paused_until) > now) continue;
    if (sEmails.has(String(l.email ?? "").toLowerCase())) continue;
    if (sPhones.has(String(l.whatsapp_normalized ?? "").replace(/\D/g, ""))) continue;
    const { data: student } = await sb.from("students").select("id").eq("lead_id", l.id).limit(1);
    if ((student?.length ?? 0) > 0) continue;
    const { data: replied } = await sb.from("lead_timeline").select("id")
      .eq("lead_id", l.id).eq("type", "lead_message_received")
      .gt("timestamp", l.trial_attended_at).limit(1);
    if ((replied?.length ?? 0) > 0) continue;              // lo lleva el closer
    const { data: waTrack } = await sb.from("wa_delivery_tracking").select("id")
      .eq("lead_id", l.id).gte("sent_at", since7d).limit(1);
    if ((waTrack?.length ?? 0) > 0) continue;
    const { data: waLog } = await sb.from("lead_timeline").select("id")
      .eq("lead_id", l.id).eq("type", "system_message_sent")
      .contains("metadata", { channel: "whatsapp" }).gte("timestamp", since7d).limit(1);
    if ((waLog?.length ?? 0) > 0) continue;                // incluye envíos manuales registrados
    eligible.push(l);
  }

  // Reparto entre los días de envío que quedan (hoy incluido).
  const quota = Math.min(DAILY_MAX, Math.ceil((eligible.length + sentToday) / remainingSendDays(nowD)));
  if (sentToday >= quota) {
    return NextResponse.json({ ok: true, skipped: "daily_quota", quota, sentToday, pending: eligible.length });
  }
  const l = eligible[0];
  if (!l) return NextResponse.json({ ok: true, processed: 0 });

  const meta = (l.meta && typeof l.meta === "object") ? l.meta as Record<string, unknown> : {};
  // Marca ANTES de enviar: nunca se reintenta.
  await sb.from("leads").update({ meta: { ...meta, reactiv_mensual_mes: mes.tag } }).eq("id", l.id);

  const firstName = (l.name || "").trim().split(/\s+/)[0] || "";
  const text = reactivMensualWhatsapp(firstName, mes.nombre);
  const wa = await sendWhatsappText(l.whatsapp_normalized!, text, { kind: KIND, channel: "setter", leadId: l.id });
  await sb.from("lead_timeline").insert({
    lead_id: l.id, type: wa.ok ? "system_message_sent" : "send_failed", author: "gelfis",
    content: wa.ok ? `💬 Mensaje mensual (${mes.nombre}) enviado a ${l.whatsapp_normalized}` : `💬 Falló el mensaje mensual (${mes.nombre}): ${wa.reason}`,
    metadata: { kind: KIND, channel: "whatsapp", mes: mes.tag, reason: wa.ok ? undefined : wa.reason },
  });
  if (!wa.ok && /^(setter_daily_cap|night_gate|hourly_cap|daily_cap)/.test(wa.reason ?? "")) {
    await stashPendingManualWa({ sb, leadId: l.id, phone: l.whatsapp_normalized!, text, kind: KIND, reason: wa.reason ?? "unknown" }).catch(() => {});
  }
  return NextResponse.json({ ok: true, lead: l.id, waOk: wa.ok, waReason: wa.ok ? null : wa.reason, quota, sentToday: sentToday + 1, pending: eligible.length - 1 });
}
