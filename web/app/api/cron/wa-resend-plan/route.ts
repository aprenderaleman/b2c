import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { sendWhatsappText } from "@/lib/whatsapp";
import { createAdminNotification } from "@/lib/admin-notifications";

/**
 * Reenvío programado de WhatsApp retenidos en el panel manual
 * (Gelfis 2026-12-15, tras la caída de Evolution del 14/12).
 *
 * Plan en system_config.wa_resend_plan:
 *   { items: [{ timeline_id, lead_id, phone, kind, text, not_before, class_id?, status? }],
 *     last_sent_at?, halted? }
 *
 * Cada tick envía COMO MUCHO 1 item (el primero sin status con
 * not_before <= ahora) y exige ≥4,5 min desde el último envío.
 * Guardas por item: el lead respondió después de que se retuvo,
 * ya convertido, ya marcado como enviado o clase ya no programada → skip.
 * Un fallo detiene el plan entero (nunca reintenta) y avisa al admin.
 * Sin plan o con wa_auto_paused → no hace nada.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEY = "wa_resend_plan";
const MIN_GAP_MS = 270_000;

type Item = {
  timeline_id: string; lead_id: string; phone: string; kind: string; text: string;
  not_before: string; class_id?: string | null; status?: string; at?: string; detail?: string;
};
type Plan = { items: Item[]; last_sent_at?: string; halted?: string };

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

  const { data: cfg } = await sb.from("system_config").select("value").eq("key", KEY).maybeSingle();
  const raw = (cfg as { value?: string } | null)?.value;
  if (!raw) return NextResponse.json({ ok: true, idle: "no_plan" });
  let plan: Plan;
  try { plan = JSON.parse(raw) as Plan; } catch { return NextResponse.json({ ok: false, error: "bad_plan" }); }
  if (plan.halted) return NextResponse.json({ ok: true, idle: "halted", halted: plan.halted });

  const { data: paused } = await sb.from("system_config").select("value").eq("key", "wa_auto_paused").maybeSingle();
  if (String((paused as { value?: string } | null)?.value ?? "false") === "true") {
    return NextResponse.json({ ok: true, idle: "wa_auto_paused" });
  }

  const now = Date.now();
  if (plan.last_sent_at && now - Date.parse(plan.last_sent_at) < MIN_GAP_MS) {
    return NextResponse.json({ ok: true, idle: "gap" });
  }

  const save = async () => {
    await sb.from("system_config").update({ value: JSON.stringify(plan), updated_at: new Date().toISOString() }).eq("key", KEY);
  };

  for (const it of plan.items) {
    if (it.status) continue;
    if (Date.parse(it.not_before) > now) break;

    const skip = async (detail: string) => { it.status = "skipped"; it.detail = detail; it.at = new Date().toISOString(); await save(); };

    // Guardas
    const { data: pend } = await sb.from("lead_timeline").select("timestamp, metadata").eq("id", it.timeline_id).maybeSingle();
    const p = pend as { timestamp: string; metadata: Record<string, unknown> } | null;
    if (!p) { await skip("pending_not_found"); continue; }
    if (p.metadata?.sent_manual_at) { await skip("ya_enviado_a_mano"); continue; }
    const { count: replies } = await sb.from("lead_timeline").select("id", { count: "exact", head: true })
      .eq("lead_id", it.lead_id).eq("type", "lead_message_received").gte("timestamp", p.timestamp);
    if (replies) { await skip("lead_respondio"); continue; }
    const { data: lead } = await sb.from("leads").select("status").eq("id", it.lead_id).maybeSingle();
    const st = (lead as { status?: string } | null)?.status ?? "";
    if (["converted", "lost", "student"].includes(st)) { await skip(`lead_${st}`); continue; }
    if (it.class_id) {
      const { data: cls } = await sb.from("classes").select("status, scheduled_at, deleted_at").eq("id", it.class_id).maybeSingle();
      const c = cls as { status: string; scheduled_at: string; deleted_at: string | null } | null;
      if (!c || c.deleted_at || c.status !== "scheduled" || Date.parse(c.scheduled_at) < now) { await skip("clase_no_vigente"); continue; }
    }

    const res = await sendWhatsappText(it.phone, it.text, { kind: it.kind, channel: "setter", leadId: it.lead_id });
    it.at = new Date().toISOString();
    if (res.ok) {
      it.status = "sent";
      plan.last_sent_at = it.at;
      await sb.from("lead_timeline").update({ metadata: { ...p.metadata, sent_manual_at: it.at, resent_by: "wa_resend_plan" } }).eq("id", it.timeline_id);
      await sb.from("lead_timeline").insert({
        lead_id: it.lead_id, type: "system_message_sent", author: "gelfis",
        content: `💬 WA retenido por la caída del 14/12 reenviado (${it.kind})`,
        metadata: { kind: it.kind, channel: "whatsapp", resend_plan: true },
      });
    } else {
      it.status = "failed"; it.detail = res.reason ?? "unknown";
      plan.halted = `fallo en ${it.phone}: ${it.detail}`;
      await createAdminNotification({
        type: "wa_resend_plan_halted", severity: "critical",
        title: "Reenvío de WhatsApp retenidos detenido",
        body: `Falló el envío a ${it.phone} (${it.detail}). No se reintenta; el resto queda sin enviar.`,
        dedupeHours: false,
      }).catch(() => null);
    }
    await save();
    return NextResponse.json({ ok: res.ok, phone: it.phone, status: it.status, detail: it.detail });
  }
  return NextResponse.json({ ok: true, idle: plan.items.every(i => i.status) ? "done" : "waiting" });
}
