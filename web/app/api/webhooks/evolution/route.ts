import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase";
import { normalizeAck, ACK_RANK, type AckStatus } from "@/lib/evolution-api";

/**
 * POST /api/webhooks/evolution?token=<EVOLUTION_WEBHOOK_TOKEN>
 *
 * Receptor de acks reales de WhatsApp (Gelfis 2026-11-28). Evolution lo
 * llama como WEBHOOK GLOBAL (WEBHOOK_GLOBAL_URL en el contenedor v2) —
 * recibe todos los eventos de todas las instancias; aquí solo nos
 * interesa MESSAGES_UPDATE para actualizar `wa_delivery_tracking`.
 *
 * Reglas duras (post-caso Saurelis):
 *   - Este endpoint NUNCA envía ni reenvía mensajes. Solo escribe estado.
 *   - Un ack nunca retrocede (DELIVERY_ACK no vuelve a SERVER_ACK).
 *   - Mensajes sin fila en tracking (p.ej. enviados por Stiv/Python o a
 *     mano desde el móvil) se ignoran en silencio.
 *
 * Auth: query ?token comparado con env EVOLUTION_WEBHOOK_TOKEN. Sin la
 * env el endpoint responde 503 y no procesa nada (inerte hasta que
 * Gelfis añada la variable en Vercel y en el .env del VPS).
 *
 * Soporta ambas formas de payload:
 *   v1: data = {key:{id,remoteJid,fromMe}, update:{status:0..5}} | [...]
 *   v2: data = {keyId, remoteJid, fromMe, status:"DELIVERY_ACK", messageId, instanceId}
 *       o   data = {key:{...}, update:{status:"..."}} según build
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AckItem = { id: string; status: AckStatus; remoteJid: string | null; fromMe: boolean | null };

function tokenOk(req: Request): boolean {
  const expected = process.env.EVOLUTION_WEBHOOK_TOKEN;
  if (!expected) return false;
  const url = new URL(req.url);
  const got = url.searchParams.get("token") ?? req.headers.get("x-webhook-token") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function extractAcks(data: unknown): AckItem[] {
  const items = Array.isArray(data) ? data : data ? [data] : [];
  const out: AckItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const it = raw as Record<string, unknown>;
    const key = (it.key ?? {}) as Record<string, unknown>;
    const update = (it.update ?? {}) as Record<string, unknown>;
    const id = (typeof it.keyId === "string" && it.keyId)
      || (typeof key.id === "string" && key.id)
      || null;
    if (!id) continue;
    const status = normalizeAck(it.status ?? update.status);
    if (!status) continue;
    const remoteJid = (typeof it.remoteJid === "string" && it.remoteJid)
      || (typeof key.remoteJid === "string" && key.remoteJid)
      || null;
    const fromMe = typeof it.fromMe === "boolean" ? it.fromMe
      : typeof key.fromMe === "boolean" ? key.fromMe : null;
    out.push({ id, status, remoteJid, fromMe });
  }
  return out;
}

export async function POST(req: Request): Promise<Response> {
  if (!process.env.EVOLUTION_WEBHOOK_TOKEN) {
    return NextResponse.json({ error: "webhook_not_configured" }, { status: 503 });
  }
  if (!tokenOk(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const event = String(payload.event ?? payload.type ?? "").toLowerCase().replace(/_/g, ".");
  const instance = typeof payload.instance === "string" ? payload.instance : null;

  if (event !== "messages.update") {
    // Resto de eventos del webhook global: 200 y fuera. Los entrantes
    // (messages.upsert) los sigue procesando el webhook por instancia
    // que apunta a agents.aprender-aleman.de.
    return NextResponse.json({ ok: true, ignored: event || "no_event" });
  }

  const acks = extractAcks(payload.data);
  if (acks.length === 0) {
    // Sin logs de Vercel a mano: guardamos el último payload no parseable
    // (recortado) para poder ajustar extractAcks si cambia el shape.
    try {
      const sbDbg = supabaseAdmin();
      await sbDbg.from("system_config").upsert({
        key: "wa_ack_last_unparsed",
        value: JSON.stringify({ at: new Date().toISOString(), instance, data: payload.data }).slice(0, 4000),
      });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, acks: 0 });
  }

  const sb = supabaseAdmin();
  const ids = Array.from(new Set(acks.map(a => a.id)));
  const { data: rows, error } = await sb
    .from("wa_delivery_tracking")
    .select("id, wa_message_id, last_status, delivered_at, check_count, context")
    .in("wa_message_id", ids);
  if (error) {
    console.error("[evolution-webhook] tracking lookup failed:", error.message);
    return NextResponse.json({ ok: false, error: "lookup_failed" }, { status: 500 });
  }

  const byMsgId = new Map<string, NonNullable<typeof rows>[number]>();
  for (const r of rows ?? []) byMsgId.set(r.wa_message_id as string, r);

  const nowIso = new Date().toISOString();
  let updated = 0;
  let unknown = 0;
  let noop = 0;

  for (const ack of acks) {
    const row = byMsgId.get(ack.id);
    if (!row) {
      // Mensaje que no registró lib/whatsapp.ts (Stiv/Python, manual desde
      // el móvil, pruebas F3, o ack que llegó antes del insert). Creamos
      // la fila mínima para que TODO lo que sale por este número quede
      // medido. Solo mensajes propios (fromMe) con número resoluble.
      // WhatsApp (2025+) identifica a muchos contactos por LID
      // (`123@lid`, `123:13@lid`, `123:99@hosted.lid`) en vez de por
      // número. Aceptamos ambos: con número → +E164; con LID → "lid:<id>".
      if (ack.fromMe === false || !ack.remoteJid) { unknown++; continue; }
      const [jidUser, jidServer = ""] = ack.remoteJid.split("@");
      const digits = jidUser.split(":")[0].replace(/\D/g, "");
      if (!digits) { unknown++; continue; }
      const phoneLabel = jidServer === "s.whatsapp.net" ? `+${digits}` : `lid:${digits}`;
      const rank = ACK_RANK[ack.status];
      const { error: insErr } = await sb.from("wa_delivery_tracking").upsert({
        wa_message_id: ack.id,
        phone_e164:    phoneLabel,
        instance:      instance ?? "unknown",
        kind:          "untracked",
        original_text: "",
        last_status:   ack.status === "ERROR" ? "PENDING" : ack.status,
        delivered_at:  rank >= ACK_RANK.DELIVERY_ACK ? nowIso : null,
        failed_at:     ack.status === "ERROR" ? nowIso : null,
        fail_reason:   ack.status === "ERROR" ? "ack_error" : null,
        last_checked_at: nowIso,
        check_count:   1,
        context: { first_ack: ack.status, last_ack: ack.status, last_ack_at: nowIso, ack_instance: instance, ack_via: "webhook", created_by: "ack_webhook" },
      }, { onConflict: "wa_message_id", ignoreDuplicates: true });
      if (insErr) console.warn("[evolution-webhook] untracked insert failed for", ack.id, insErr.message);
      else updated++;
      continue;
    }

    const current = (row.last_status as AckStatus) ?? "PENDING";
    const currentRank = ACK_RANK[current] ?? 0;
    const patch: Record<string, unknown> = {
      last_checked_at: nowIso,
      check_count: Number(row.check_count ?? 0) + 1,
      context: {
        ...((row.context as Record<string, unknown>) ?? {}),
        last_ack: ack.status,
        last_ack_at: nowIso,
        ack_instance: instance,
        ack_via: "webhook",
      },
    };

    if (ack.status === "ERROR") {
      patch.failed_at = nowIso;
      patch.fail_reason = "ack_error";
    } else if (ACK_RANK[ack.status] > currentRank) {
      patch.last_status = ack.status;
      if (ACK_RANK[ack.status] >= ACK_RANK.DELIVERY_ACK && !row.delivered_at) {
        patch.delivered_at = nowIso;
      }
      // Si estaba marcado stuck/failed por el sistema viejo y ahora llega
      // entrega real, lo recuperamos como entregado.
      if (ACK_RANK[ack.status] >= ACK_RANK.DELIVERY_ACK) {
        patch.recovered_at = nowIso;
      }
    } else {
      noop++;
    }

    const { error: upErr } = await sb.from("wa_delivery_tracking").update(patch).eq("id", row.id);
    if (upErr) {
      console.warn("[evolution-webhook] update failed for", ack.id, upErr.message);
    } else {
      updated++;
    }
  }

  return NextResponse.json({ ok: true, instance, acks: acks.length, updated, unknown, noop });
}

export async function GET(): Promise<Response> {
  return NextResponse.json({
    ok: true,
    configured: Boolean(process.env.EVOLUTION_WEBHOOK_TOKEN),
    accepts: ["MESSAGES_UPDATE"],
  });
}
