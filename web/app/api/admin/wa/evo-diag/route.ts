import { NextResponse } from "next/server";
import { getEvolutionConfig } from "@/lib/evolution-api";

/**
 * GET /api/admin/wa/evo-diag?mode=state|findall|find-msg|delete-session&...
 *
 * Diagnóstico one-shot de Evolution. Auth con CRON_SECRET. Herramienta
 * de ops: para saber qué shape de endpoint responde realmente nuestra
 * instalación Evolution antes de arreglar los crons de delivery.
 *
 * Modes:
 *   - state (default): connectionState de la instancia activa
 *   - findall: findMessages sin filtro (últimos N) — a ver shape
 *   - find-msg&id=XXX: findMessages filtrado por key.id
 *   - delete-session&phone=E164: prueba el endpoint deleteSession
 *   - find-by-chat&phone=E164: findMessages con where.key.remoteJid
 */

export const runtime  = "nodejs";
export const dynamic  = "force-dynamic";

function authorised(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const bearer = req.headers.get("authorization");
  if (bearer && bearer.toLowerCase().startsWith("bearer ") && bearer.slice(7).trim() === expected) return true;
  return req.headers.get("x-cron-secret") === expected;
}

async function getActiveInstance(): Promise<string> {
  const { supabaseAdmin } = await import("@/lib/supabase");
  const sb = supabaseAdmin();
  const { data } = await sb.from("system_config").select("value").eq("key", "wa_setter_instance").maybeSingle();
  return ((data as { value?: string } | null)?.value) ?? process.env.EVOLUTION_INSTANCE_MAIN ?? "aprender-aleman-main";
}

type Probe = { label: string; method: "GET"|"POST"; path: string; body?: unknown };
async function probe(evoUrl: string, evoKey: string, p: Probe) {
  try {
    const res = await fetch(`${evoUrl}${p.path}`, {
      method: p.method,
      headers: {
        apikey: evoKey,
        ...(p.body ? { "Content-Type": "application/json" } : {}),
      },
      body: p.body ? JSON.stringify(p.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let json: unknown = null;
    try { json = JSON.parse(text); } catch {}
    return { label: p.label, method: p.method, path: p.path, status: res.status, body: json ?? text.slice(0, 2000) };
  } catch (e) {
    return { label: p.label, method: p.method, path: p.path, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function GET(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const evoCfg = await getEvolutionConfig();
  const evoUrl = evoCfg.url;
  const evoKey = evoCfg.key;
  if (!evoUrl || !evoKey) return NextResponse.json({ error: "evolution_env_missing" }, { status: 503 });

  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") ?? "state";
  const inst = url.searchParams.get("instance") ?? await getActiveInstance();
  const id = url.searchParams.get("id");
  const phone = url.searchParams.get("phone");
  const digits = phone ? phone.replace(/\D/g, "") : null;
  const jid = digits ? `${digits}@s.whatsapp.net` : null;

  // 2026-11-28: ?base=https://evolution2.aprender-aleman.de&v=2 → probar
  // la instalación v2 PARALELA sin tocar system_config (misma API key).
  // Solo se aceptan hosts *.aprender-aleman.de.
  const baseOverride = url.searchParams.get("base");
  let probeUrl = evoUrl;
  let version: 1 | 2 = evoCfg.version;
  if (baseOverride) {
    try {
      const u = new URL(baseOverride);
      if (u.protocol !== "https:" || !u.hostname.endsWith(".aprender-aleman.de")) {
        return NextResponse.json({ error: "base_not_allowed" }, { status: 400 });
      }
      probeUrl = `${u.protocol}//${u.host}`;
    } catch {
      return NextResponse.json({ error: "base_invalid" }, { status: 400 });
    }
  }
  if (url.searchParams.get("v") === "2") version = 2;
  if (url.searchParams.get("v") === "1") version = 1;

  const probes: Probe[] = [];
  if (mode === "v2-check") {
    // Smoke test de una instalación: raíz (devuelve version), instancias,
    // estado de la instancia y config de webhook.
    probes.push({ label: "root_version", method: "GET", path: `/` });
    probes.push({ label: "fetchInstances", method: "GET", path: `/instance/fetchInstances` });
    probes.push({ label: "connectionState", method: "GET", path: `/instance/connectionState/${encodeURIComponent(inst)}` });
    probes.push({ label: "webhook_find", method: "GET", path: `/webhook/find/${encodeURIComponent(inst)}` });
  }
  if (mode === "send-text" && digits) {
    // Envío de PRUEBA — solo para la matriz F3. Requiere ?confirm=1 y un
    // texto; usa el cuerpo de la versión indicada. No pasa por los
    // guardrails de lib/whatsapp.ts a propósito (está pausado todo), así
    // que el destinatario debe ser SIEMPRE un número del equipo.
    const text = url.searchParams.get("text") ?? "";
    if (url.searchParams.get("confirm") !== "1" || text.length < 3) {
      return NextResponse.json({ error: "send_requires_confirm_and_text" }, { status: 400 });
    }
    const { buildSendTextBody } = await import("@/lib/evolution-api");
    probes.push({
      label: `sendText_v${version}`, method: "POST",
      path: `/message/sendText/${encodeURIComponent(inst)}`,
      body: buildSendTextBody(version, digits, text),
    });
  }
  if (mode === "state" || mode === "all") {
    probes.push({ label: "connectionState", method: "GET", path: `/instance/connectionState/${encodeURIComponent(inst)}` });
    probes.push({ label: "fetchInstances", method: "GET", path: `/instance/fetchInstances?instanceName=${encodeURIComponent(inst)}` });
  }
  if (mode === "findall" || mode === "all") {
    probes.push({ label: "findMessages_empty_body",     method: "POST", path: `/chat/findMessages/${encodeURIComponent(inst)}`, body: {} });
    probes.push({ label: "findMessages_with_where",     method: "POST", path: `/chat/findMessages/${encodeURIComponent(inst)}`, body: { where: {}, limit: 5 } });
    probes.push({ label: "message_findMessages",        method: "POST", path: `/message/findMessages/${encodeURIComponent(inst)}`, body: {} });
  }
  if (mode === "find-msg" && id) {
    probes.push({ label: "find_msg_shapeA", method: "POST", path: `/chat/findMessages/${encodeURIComponent(inst)}`, body: { where: { key: { id } } } });
    probes.push({ label: "find_msg_shapeB", method: "POST", path: `/chat/findMessages/${encodeURIComponent(inst)}`, body: { where: { keyId: id } } });
    probes.push({ label: "find_msg_shapeC", method: "POST", path: `/message/findMessages/${encodeURIComponent(inst)}`, body: { where: { key: { id } } } });
  }
  if (mode === "find-by-chat" && jid) {
    probes.push({ label: "find_by_chat_shapeA", method: "POST", path: `/chat/findMessages/${encodeURIComponent(inst)}`, body: { where: { key: { remoteJid: jid } }, limit: 10 } });
    probes.push({ label: "find_by_chat_shapeB", method: "POST", path: `/chat/findMessages/${encodeURIComponent(inst)}`, body: { where: { remoteJid: jid }, limit: 10 } });
  }
  if (mode === "delete-session" && digits) {
    probes.push({ label: "ds_shapeA_body_number", method: "POST", path: `/chat/deleteSession/${encodeURIComponent(inst)}`, body: { number: digits } });
    probes.push({ label: "ds_shapeB_body_jid",    method: "POST", path: `/chat/deleteSession/${encodeURIComponent(inst)}`, body: { jid } });
    probes.push({ label: "ds_shapeC_delete",      method: "DELETE" as never, path: `/chat/deleteSession/${encodeURIComponent(inst)}`, body: { number: digits } });
    probes.push({ label: "ds_shapeD_message_ds",  method: "POST", path: `/message/deleteSession/${encodeURIComponent(inst)}`, body: { number: digits } });
  }
  // 2026-12-15: logout limpio de una instancia v2 con la sesión corrupta
  // (401 al revincular). Solo con instance explícito y nunca en v1.
  if (mode === "logout" && url.searchParams.get("instance") && version === 2) {
    probes.push({ label: "logout", method: "DELETE" as never, path: `/instance/logout/${encodeURIComponent(inst)}` });
    probes.push({ label: "connectionState", method: "GET", path: `/instance/connectionState/${encodeURIComponent(inst)}` });
  }
  if (mode === "webhook-find") {
    probes.push({ label: "webhook_find", method: "GET", path: `/webhook/find/${encodeURIComponent(inst)}` });
  }
  if (mode === "endpoints") {
    probes.push({ label: "root", method: "GET", path: `/` });
    probes.push({ label: "manager", method: "GET", path: `/manager` });
  }
  if (mode === "chat-list-endpoints") {
    // Explore what's available under /chat
    probes.push({ label: "findChats_POST", method: "POST", path: `/chat/findChats/${encodeURIComponent(inst)}`, body: {} });
    probes.push({ label: "findContacts_POST", method: "POST", path: `/chat/findContacts/${encodeURIComponent(inst)}`, body: {} });
    probes.push({ label: "fetchStatus_GET", method: "GET", path: `/chat/fetchStatus/${encodeURIComponent(inst)}` });
    probes.push({ label: "whatsappNumbers_POST", method: "POST", path: `/chat/whatsappNumbers/${encodeURIComponent(inst)}`, body: { numbers: ["491234567890"] } });
    probes.push({ label: "sendPresence_POST", method: "POST", path: `/chat/sendPresence/${encodeURIComponent(inst)}`, body: { number: "491234567890", presence: "available" } });
  }

  const results = [];
  for (const p of probes) results.push(await probe(probeUrl, evoKey, p));

  return NextResponse.json({
    ok: true, instance: inst, mode, version,
    base: probeUrl.replace(/^https?:\/\//, ""), base_source: baseOverride ? "override" : evoCfg.source,
    results,
  });
}
