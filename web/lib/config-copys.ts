import { supabaseAdmin } from "./supabase";

/**
 * Copys editables desde system_config (CRM Closer F4, Gelfis 2026-11-25).
 * Gelfis redacta los textos definitivos sin deploy: edita la clave en
 * /admin/closers (o directamente en la tabla) y el panel la usa a los
 * 60s como mucho. Sin fila en system_config se usa el texto por defecto.
 *
 * Placeholders: {nombre} (nombre de pila del lead) y {enlace} (URL de
 * reagenda). Uno desconocido se deja tal cual para que se vea el error.
 */

const CACHE_MS = 60_000;
const _cache = new Map<string, { v: string | null; at: number }>();

export async function getConfigValue(key: string): Promise<string | null> {
  const hit = _cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.v;
  try {
    const sb = supabaseAdmin();
    const { data } = await sb
      .from("system_config")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    const v = (data as { value: string | null } | null)?.value ?? null;
    _cache.set(key, { v, at: Date.now() });
    return v;
  } catch {
    return hit?.v ?? null;
  }
}

export function invalidateConfigCopys(): void {
  _cache.clear();
}

export function renderCopy(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (full, k: string) => vars[k] ?? full);
}

export const CLOSER_COPY_REAGENDA_KEY = "closer_copy_reagenda";

export const CLOSER_COPY_REAGENDA_DEFAULT = [
  "Hola {nombre} 👋",
  "",
  "Como hablamos, aquí tienes el enlace para elegir",
  "la nueva fecha de tu clase de prueba:",
  "👉 {enlace}",
  "",
  "Mientras antes agendes, más pronto sales con tu",
  "plan personalizado para tu meta con el alemán.",
].join("\n");

/** Copy de reagenda del closer: system_config o el default. */
export async function getCloserReagendaCopy(vars: { nombre: string; enlace: string }): Promise<string> {
  const tpl = (await getConfigValue(CLOSER_COPY_REAGENDA_KEY)) || CLOSER_COPY_REAGENDA_DEFAULT;
  return renderCopy(tpl, vars);
}

// ── Rescate de no-shows por el closer (Gelfis 2026-12-02) ────────────────
// WhatsApp que el closer COPIA y envía él mismo (no sale automático). Se
// usa cuando el lead no asistió a su clase de prueba. Placeholders:
// {nombre} {enlace} {closer} {meta}. Editable sin deploy en system_config
// (clave closer_copy_rescate).

export const CLOSER_COPY_RESCATE_KEY = "closer_copy_rescate";

export const CLOSER_COPY_RESCATE_DEFAULT = [
  "¡Hola {nombre}! 👋 Soy {closer}, de Aprender-Aleman.de.",
  "",
  "Gracias por la breve conversación de hace un rato. Para agendar tu nueva clase de prueba, elige aquí el día y la hora que mejor te vengan (te lleva un minuto):",
  "",
  "👉 {enlace}",
  "",
  "La clase de prueba es gratis: 40 minutos en vivo con tu profe, y sales sabiendo tu nivel real y el plan para cumplir tus objetivos con el alemán.",
  "",
  "¿Me avisas por aquí cuando la tengas? 😊",
  "— {closer}, Aprender-Aleman.de",
].join("\n");

/** Meta del lead (enum lead_goal) en lenguaje natural para los copys. */
export const META_LABEL: Record<string, string> = {
  work:            "conseguir un mejor trabajo",
  visa:            "tus trámites y tu visa",
  studies:         "tus estudios",
  exam:            "tu examen oficial",
  travel:          "tu meta con el alemán",
  already_in_dach: "desenvolverte en tu día a día",
};

export async function getCloserRescateCopy(vars: { nombre: string; enlace: string; closer: string; meta: string }): Promise<string> {
  const tpl = (await getConfigValue(CLOSER_COPY_RESCATE_KEY)) || CLOSER_COPY_RESCATE_DEFAULT;
  return renderCopy(tpl, vars);
}
