/**
 * Adaptador de versión de Evolution API (Gelfis 2026-11-28).
 *
 * Contexto: la instancia v1.8.6/1.8.7 (Baileys viejo) deja mensajes en
 * "Esperando el mensaje" de forma intermitente. El plan es levantar
 * Evolution v2.3.x en paralelo (evolution2.aprender-aleman.de), vincular
 * el MISMO número V6 como segundo dispositivo, probar y cortar.
 *
 * Para que el cutover no requiera tocar código, los call sites leen la
 * config desde aquí:
 *
 *   - URL:     system_config.evolution_api_url  → env EVOLUTION_API_URL
 *   - Versión: system_config.evolution_api_version → env EVOLUTION_API_VERSION → 1
 *   - API key: env EVOLUTION_API_KEY (misma en ambos contenedores)
 *
 * Los cuerpos de request difieren entre v1 y v2:
 *
 *   sendText   v1 {number, options:{delay,presence,linkPreview}, textMessage:{text}}
 *              v2 {number, text, delay, linkPreview}
 *   sendAudio  v1 {number, options:{delay,presence}, audioMessage:{audio}}
 *              v2 {number, audio, delay, encoding:true}
 *   webhook/set v1 {enabled,url,webhookByEvents,webhookBase64,events}
 *               v2 {webhook:{enabled,url,byEvents,base64,events}}
 *
 * Cache 30s para no martillar system_config desde cada cron.
 */

export type EvolutionVersion = 1 | 2;

export type EvolutionConfig = {
  url: string | null;
  key: string | null;
  version: EvolutionVersion;
  /** De dónde salió la URL — útil en diag. */
  source: "system_config" | "env" | "missing";
};

let _cache: { cfg: EvolutionConfig; ts: number } | null = null;
const CACHE_MS = 30_000;

function parseVersion(raw: unknown): EvolutionVersion | null {
  const s = String(raw ?? "").trim();
  if (s === "2" || s.startsWith("2.")) return 2;
  if (s === "1" || s.startsWith("1.")) return 1;
  return null;
}

export async function getEvolutionConfig(opts: { fresh?: boolean } = {}): Promise<EvolutionConfig> {
  if (!opts.fresh && _cache && Date.now() - _cache.ts < CACHE_MS) return _cache.cfg;

  const envUrl = (process.env.EVOLUTION_API_URL ?? "").replace(/\/$/, "") || null;
  const envKey = process.env.EVOLUTION_API_KEY ?? null;
  const envVersion = parseVersion(process.env.EVOLUTION_API_VERSION);

  let dbUrl: string | null = null;
  let dbVersion: EvolutionVersion | null = null;
  try {
    const { supabaseAdmin } = await import("./supabase");
    const sb = supabaseAdmin();
    const { data } = await sb
      .from("system_config")
      .select("key, value")
      .in("key", ["evolution_api_url", "evolution_api_version"]);
    for (const row of (data ?? []) as Array<{ key: string; value: unknown }>) {
      const v = String(row.value ?? "").trim();
      if (!v) continue;
      if (row.key === "evolution_api_url" && /^https?:\/\//.test(v)) dbUrl = v.replace(/\/$/, "");
      if (row.key === "evolution_api_version") dbVersion = parseVersion(v);
    }
  } catch {
    // sin BD → env
  }

  const url = dbUrl ?? envUrl;
  const cfg: EvolutionConfig = {
    url,
    key: envKey,
    version: dbVersion ?? envVersion ?? 1,
    source: dbUrl ? "system_config" : envUrl ? "env" : "missing",
  };
  _cache = { cfg, ts: Date.now() };
  return cfg;
}

/** Headers estándar para cualquier llamada a Evolution. */
export function evolutionHeaders(key: string, json = true): Record<string, string> {
  return json
    ? { apikey: key, "Content-Type": "application/json; charset=utf-8" }
    : { apikey: key };
}

export function buildSendTextBody(version: EvolutionVersion, digits: string, text: string): unknown {
  if (version === 2) {
    return { number: digits, text, delay: 1200, linkPreview: false };
  }
  return {
    number: digits,
    options: { delay: 1200, presence: "composing", linkPreview: false },
    textMessage: { text },
  };
}

export function buildSendAudioBody(version: EvolutionVersion, digits: string, audio: string): unknown {
  if (version === 2) {
    // encoding:true → Evolution convierte a opus/ogg (nota de voz real).
    return { number: digits, audio, delay: 1200, encoding: true };
  }
  return {
    number: digits,
    options: { delay: 1200, presence: "recording" },
    audioMessage: { audio },
  };
}

export function buildWebhookSetBody(
  version: EvolutionVersion,
  url: string,
  events: string[],
  opts: { base64?: boolean } = {},
): unknown {
  if (version === 2) {
    return {
      webhook: {
        enabled: true,
        url,
        byEvents: false,
        base64: opts.base64 ?? false,
        events,
      },
    };
  }
  return {
    enabled: true,
    url,
    webhookByEvents: false,
    webhookBase64: opts.base64 ?? false,
    events,
  };
}

/**
 * Normaliza la respuesta de /webhook/find (v1 devuelve plano; v2 puede
 * envolver en {webhook:{...}} según build).
 */
export function readWebhookFind(data: unknown): { url: string | null; enabled: boolean; events: string[] } {
  const d = (data ?? {}) as Record<string, unknown>;
  const inner = (typeof d.webhook === "object" && d.webhook ? d.webhook : d) as Record<string, unknown>;
  return {
    url: typeof inner.url === "string" ? inner.url : null,
    enabled: inner.enabled === true,
    events: Array.isArray(inner.events) ? (inner.events as string[]) : [],
  };
}

/**
 * Normaliza el ack de un MESSAGES_UPDATE (v1 numérico, v2 string).
 *   v1: data.update.status ∈ {0 ERROR,1 PENDING,2 SERVER_ACK,3 DELIVERY_ACK,4 READ,5 PLAYED}
 *   v2: data.status ∈ "PENDING"|"SERVER_ACK"|"DELIVERY_ACK"|"READ"|"PLAYED"|"ERROR"
 */
export type AckStatus = "PENDING" | "SERVER_ACK" | "DELIVERY_ACK" | "READ" | "PLAYED" | "ERROR";
const NUMERIC_ACK: Record<number, AckStatus> = {
  0: "ERROR", 1: "PENDING", 2: "SERVER_ACK", 3: "DELIVERY_ACK", 4: "READ", 5: "PLAYED",
};
export function normalizeAck(raw: unknown): AckStatus | null {
  if (typeof raw === "number") return NUMERIC_ACK[raw] ?? null;
  const s = String(raw ?? "").trim().toUpperCase();
  if (!s) return null;
  if (/^\d$/.test(s)) return NUMERIC_ACK[Number(s)] ?? null;
  if (s === "DELIVERY" || s === "DELIVERED") return "DELIVERY_ACK";
  if (s === "SERVER") return "SERVER_ACK";
  if (s === "READ_SELF") return "READ";
  if (["PENDING", "SERVER_ACK", "DELIVERY_ACK", "READ", "PLAYED", "ERROR"].includes(s)) return s as AckStatus;
  return null;
}

/** Orden de progresión de acks — nunca retrocedemos un estado. */
export const ACK_RANK: Record<AckStatus, number> = {
  ERROR: -1, PENDING: 0, SERVER_ACK: 1, DELIVERY_ACK: 2, READ: 3, PLAYED: 4,
};
