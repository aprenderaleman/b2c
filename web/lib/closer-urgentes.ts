import { supabaseAdmin } from "./supabase";
import { getLastContacts, type LastContact } from "./contacts";
import { closerScopeIds, closerFirstNames, HOLD_MS } from "./closer-alias";

/**
 * CRM Closer F2 (Gelfis 2026-11-25) — cola derivada de /closer/urgentes.
 * Sin estado propio: todo se calcula al leer desde leads + lead_contacts
 * + tareas_closer.
 *
 * Cuatro tramos (Gelfis 2026-11-27):
 *   bono       — asistió hace <48h: el Bono de Acción Rápida sigue VIVO.
 *     Las primeras 24h está "en espera" (la llamada la marca la tarea de
 *     las 24h, F5); después se ordena por bono restante.
 *   post_trial — asistió hace 2–7 días sin cierre (bono vencido, ventana
 *     aún caliente).
 *   no_show    — no asistió al trial.
 *   antiguo    — asistió hace más de 7 días sin convertir (backlog que se
 *     trabaja poco a poco) o asignado a mano. Sin sesión-plan: esos viven
 *     en /closer/leads (ruta viva, fuera del menú).
 *   seguimiento — ya CONTACTADO por el closer (≥1 acción registrada que
 *     no sea nota) y aún sin cerrar: su pipeline de trabajo. Las otras
 *     pestañas quedan como colas de "a quién me falta tocar"
 *     (Gelfis 2026-11-27).
 *
 * Seguimiento pactado (Gelfis 2026-11-27): un lead con tarea
 * seguimiento_fecha pendiente y FUTURA se oculta de la cola y reaparece
 * cuando llega la fecha, con chip "📆 Seguimiento".
 */

export const BONO_MS   = 48 * 3_600_000;
/** Sin espera (Gelfis 2026-12-12): 25 de 32 ventas se cerraron en los dos
 * días siguientes a la clase, así que el lead se llama el mismo día. Antes
 * eran 24 h "en espera". */
export const ESPERA_MS = 0;
/** Asistidos más viejos que esto pasan de Post-trial a Antiguos. */
export const POST_TRIAL_VENTANA_MS = 7 * 24 * 3_600_000;

export type CloserUrgenteTramo = "bono" | "post_trial" | "no_show" | "antiguo" | "seguimiento" | "otro";

export type CloserUrgenteItem = {
  leadId: string;
  nombre: string;
  whatsapp: string | null;
  tramo: CloserUrgenteTramo;
  trialAttendedAt: string | null;
  trialAbsentAt: string | null;
  fechaAsignacion: string | null;
  /** ms que quedan de bono (asistencia + 48h); null si venció o no aplica */
  bonoRestanteMs: number | null;
  /** true → aún no pasaron 24h del trial: no llamar todavía */
  enEspera: boolean;
  /** Fecha del seguimiento pactado ya vencido (el lead reaparece con chip) */
  seguimientoAt: string | null;
  ultimoContacto: LastContact | null;
  /** Cartera compartida: closer dueño del lead cuando no es quien mira. */
  duenoNombre: string | null;
  /** Otro closer registró la última acción hace menos de HOLD_DAYS días. */
  llevaNombre: string | null;
  llevaAt: string | null;
  /** Notas del profe sobre el lead, la más reciente primero (hover en la
   *  lista, Gelfis 2026-12-14). */
  notasProfe: Array<{ autor: string; texto: string; at: string }>;
};

export type CloserUrgentes = {
  bono: CloserUrgenteItem[];
  postTrial: CloserUrgenteItem[];
  noShows: CloserUrgenteItem[];
  antiguos: CloserUrgenteItem[];
  /** Ya contactados por el closer, sin cerrar: su pipeline */
  seguimiento: CloserUrgenteItem[];
  /** Los lleva otro closer (última acción suya, reciente): no llamar. */
  conOtro: CloserUrgenteItem[];
  /** Leads ocultos por seguimiento pactado con fecha futura */
  ocultosSeguimiento: number;
};

type LeadRow = {
  id: string;
  name: string | null;
  whatsapp_normalized: string | null;
  estado_cierre: string | null;
  status: string;
  trial_attended_at: string | null;
  trial_absent_at: string | null;
  fecha_asignacion_closer: string | null;
  sesion_plan_at: string | null;
  closer_id: string;
};

export async function getCloserUrgentes(closerId: string): Promise<CloserUrgentes> {
  const sb = supabaseAdmin();
  const now = Date.now();

  // Cartera compartida: el closer alias del admin ve también los leads de
  // los demás closers activos; un closer normal solo los suyos.
  const scope = await closerScopeIds(closerId);

  const { data } = await sb
    .from("leads")
    .select("id, name, whatsapp_normalized, estado_cierre, status, trial_attended_at, trial_absent_at, fecha_asignacion_closer, sesion_plan_at, closer_id")
    .in("closer_id", scope)
    .in("estado_cierre", ["activo", "seguimiento_pactado"])
    .not("status", "in", "(converted,lost)")
    .limit(500);

  const rows = (data ?? []) as LeadRow[];

  // Seguimientos pactados pendientes: futuro → ocultar; vencido → chip.
  const segFuturo = new Set<string>();
  const segVencido = new Map<string, string>();
  if (rows.length > 0) {
    const { data: tareas } = await sb
      .from("tareas_closer")
      .select("lead_id, fecha_programada")
      .eq("tipo", "seguimiento_fecha")
      .is("fecha_completada", null)
      .in("lead_id", rows.map((r) => r.id));
    for (const t of (tareas ?? []) as Array<{ lead_id: string; fecha_programada: string }>) {
      if (new Date(t.fecha_programada).getTime() > now) {
        segFuturo.add(t.lead_id);
      } else {
        const prev = segVencido.get(t.lead_id);
        if (!prev || t.fecha_programada < prev) segVencido.set(t.lead_id, t.fecha_programada);
      }
    }
  }

  // Acciones de CUALQUIER closer sobre estos leads (no notas):
  //  - contactados: los que tocó ESTE closer → su pestaña "En seguimiento".
  //  - lleva: autor de la última acción reciente; si es otro closer, el
  //    lead sale de las colas de pendientes para no pisarse.
  const contactados = new Set<string>();
  const ultima = new Map<string, { closerId: string; at: string }>();
  if (rows.length > 0) {
    const { data: acciones } = await sb
      .from("acciones_closer")
      .select("lead_id, tipo, closer_id, created_at")
      .in("lead_id", rows.map((r) => r.id))
      .limit(5000);
    for (const a of (acciones ?? []) as Array<{ lead_id: string; tipo: string; closer_id: string; created_at: string }>) {
      if (a.tipo === "nota") continue;
      if (a.closer_id === closerId) contactados.add(a.lead_id);
      const prev = ultima.get(a.lead_id);
      if (!prev || a.created_at > prev.at) ultima.set(a.lead_id, { closerId: a.closer_id, at: a.created_at });
    }
  }
  const nombres = await closerFirstNames([
    ...rows.map((r) => r.closer_id),
    ...[...ultima.values()].map((u) => u.closerId),
  ]);
  const llevaOtro = (leadId: string): { closerId: string; at: string } | null => {
    const u = ultima.get(leadId);
    if (!u || u.closerId === closerId) return null;
    return now - new Date(u.at).getTime() < HOLD_MS ? u : null;
  };

  const lastContacts = await getLastContacts(rows.map((r) => r.id));

  // Notas del profe (lead_timeline teacher_note) para verlas con hover
  // desde la lista sin abrir la ficha. Máximo 3 por lead.
  const notasProfe = new Map<string, Array<{ autor: string; texto: string; at: string }>>();
  if (rows.length > 0) {
    const { data: notas } = await sb
      .from("lead_timeline")
      .select("lead_id, author, content, timestamp")
      .eq("type", "teacher_note")
      .in("lead_id", rows.map((r) => r.id))
      .order("timestamp", { ascending: false })
      .limit(2000);
    for (const n of (notas ?? []) as Array<{ lead_id: string; author: string | null; content: string | null; timestamp: string }>) {
      if (!n.content?.trim()) continue;
      const arr = notasProfe.get(n.lead_id) ?? [];
      if (arr.length < 3) arr.push({ autor: n.author || "Profe", texto: n.content.trim(), at: n.timestamp });
      notasProfe.set(n.lead_id, arr);
    }
  }

  const toItem = (r: LeadRow, tramo: CloserUrgenteTramo): CloserUrgenteItem => {
    const attendedMs = r.trial_attended_at ? new Date(r.trial_attended_at).getTime() : null;
    const bonoFin = attendedMs !== null ? attendedMs + BONO_MS : null;
    return {
      leadId: r.id,
      nombre: r.name ?? "(sin nombre)",
      whatsapp: r.whatsapp_normalized,
      tramo,
      trialAttendedAt: r.trial_attended_at,
      trialAbsentAt: r.trial_absent_at,
      fechaAsignacion: r.fecha_asignacion_closer,
      bonoRestanteMs: (tramo === "bono" || tramo === "seguimiento") && bonoFin !== null && bonoFin > now ? bonoFin - now : null,
      enEspera: tramo === "bono" && attendedMs !== null && now - attendedMs < ESPERA_MS,
      seguimientoAt: segVencido.get(r.id) ?? null,
      ultimoContacto: lastContacts.get(r.id) ?? null,
      duenoNombre: r.closer_id !== closerId ? (nombres.get(r.closer_id) ?? "otro closer") : null,
      llevaNombre: llevaOtro(r.id) ? (nombres.get(llevaOtro(r.id)!.closerId) ?? "otro closer") : null,
      llevaAt: llevaOtro(r.id)?.at ?? null,
      notasProfe: notasProfe.get(r.id) ?? [],
    };
  };

  const bono: CloserUrgenteItem[] = [];
  const postTrial: CloserUrgenteItem[] = [];
  const noShows: CloserUrgenteItem[] = [];
  const antiguos: CloserUrgenteItem[] = [];
  const seguimiento: CloserUrgenteItem[] = [];
  const conOtro: CloserUrgenteItem[] = [];
  let ocultosSeguimiento = 0;

  for (const r of rows) {
    // Los leads del funnel /sesion-plan viven en /closer/leads (semáforo
    // + cadencias). OJO: la sesión de plan también escribe
    // trial_attended_at (sesion-resultado) — sin este filtro saldrían
    // duplicados.
    if (r.sesion_plan_at) continue;

    // Seguimiento pactado a futuro: fuera de la cola hasta su fecha.
    if (segFuturo.has(r.id)) { ocultosSeguimiento++; continue; }

    // Lo lleva otro closer (última acción suya, reciente) → fuera de las
    // colas de trabajo, visible en "Con otro closer".
    if (llevaOtro(r.id)) { conOtro.push(toItem(r, "otro")); continue; }

    // Ya contactado → pipeline "En seguimiento" (las demás pestañas son
    // colas de pendientes por tocar).
    if (contactados.has(r.id)) { seguimiento.push(toItem(r, "seguimiento")); continue; }

    const attendedAge = r.trial_attended_at ? now - new Date(r.trial_attended_at).getTime() : null;
    if (attendedAge !== null && attendedAge < BONO_MS) {
      bono.push(toItem(r, "bono"));
    } else if (attendedAge !== null && attendedAge < POST_TRIAL_VENTANA_MS) {
      postTrial.push(toItem(r, "post_trial"));
    } else if (attendedAge !== null) {
      // Asistió hace más de 7 días sin convertir → backlog "Antiguos".
      antiguos.push(toItem(r, "antiguo"));
    } else if (r.trial_absent_at) {
      noShows.push(toItem(r, "no_show"));
    } else {
      antiguos.push(toItem(r, "antiguo"));
    }
  }

  // Bono: activos por bono restante (menos tiempo arriba); los "en
  // espera" al final, por hora de asistencia.
  bono.sort((a, b) => {
    if (a.enEspera !== b.enEspera) return a.enEspera ? 1 : -1;
    if (!a.enEspera) {
      const ba = a.bonoRestanteMs ?? Number.MAX_SAFE_INTEGER;
      const bb = b.bonoRestanteMs ?? Number.MAX_SAFE_INTEGER;
      if (ba !== bb) return ba - bb;
    }
    return new Date(a.trialAttendedAt ?? 0).getTime() - new Date(b.trialAttendedAt ?? 0).getTime();
  });

  // Post-trial: el más viejo dentro de la ventana primero (se enfría).
  postTrial.sort((a, b) =>
    new Date(a.trialAttendedAt ?? 0).getTime() - new Date(b.trialAttendedAt ?? 0).getTime());

  // No-shows: el más reciente primero (rescate caliente).
  noShows.sort((a, b) =>
    new Date(b.trialAbsentAt ?? 0).getTime() - new Date(a.trialAbsentAt ?? 0).getTime());

  // Antiguos: sin contacto primero, luego último contacto más viejo.
  antiguos.sort((a, b) => {
    const ca = a.ultimoContacto ? new Date(a.ultimoContacto.occurred_at).getTime() : 0;
    const cb = b.ultimoContacto ? new Date(b.ultimoContacto.occurred_at).getTime() : 0;
    return ca - cb;
  });

  // En seguimiento: seguimiento vencido primero, luego bono vivo, luego
  // último contacto más viejo (toca re-tocar).
  seguimiento.sort((a, b) => {
    const sa = a.seguimientoAt ? 0 : 1;
    const sb2 = b.seguimientoAt ? 0 : 1;
    if (sa !== sb2) return sa - sb2;
    const ba = a.bonoRestanteMs !== null ? 0 : 1;
    const bb = b.bonoRestanteMs !== null ? 0 : 1;
    if (ba !== bb) return ba - bb;
    const ca = a.ultimoContacto ? new Date(a.ultimoContacto.occurred_at).getTime() : 0;
    const cb = b.ultimoContacto ? new Date(b.ultimoContacto.occurred_at).getTime() : 0;
    return ca - cb;
  });

  conOtro.sort((a, b) => new Date(b.llevaAt ?? 0).getTime() - new Date(a.llevaAt ?? 0).getTime());

  return { bono, postTrial, noShows, antiguos, seguimiento, conOtro, ocultosSeguimiento };
}

// ── Buscador del closer (Gelfis 2026-11-27, clonado del setter) ─────────
// Busca SOLO entre los leads asignados al closer, en todos los campos:
// nombre, email y teléfono por subcadena de dígitos.

export type CloserSearchRow = {
  leadId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  createdAt: string;
};

export async function searchLeadsForCloser(closerId: string, q: string): Promise<CloserSearchRow[]> {
  const query = q.trim();
  if (query.length < 2) return [];

  const sb = supabaseAdmin();
  const safe = query.replace(/[%,()]/g, "");
  const digits = query.replace(/\D/g, "");

  const ors = [
    `name.ilike.%${safe}%`,
    `email.ilike.%${safe}%`,
    `whatsapp_normalized.ilike.%${safe}%`,
    `whatsapp_raw.ilike.%${safe}%`,
  ];
  if (digits.length >= 3 && digits !== safe) {
    ors.push(`whatsapp_normalized.ilike.%${digits}%`);
    ors.push(`whatsapp_raw.ilike.%${digits}%`);
  }

  const { data } = await sb
    .from("leads")
    .select("id, name, email, whatsapp_normalized, whatsapp_raw, status, created_at")
    .in("closer_id", await closerScopeIds(closerId))
    .or(ors.join(","))
    .order("created_at", { ascending: false })
    .limit(50);

  return ((data ?? []) as Array<{
    id: string; name: string | null; email: string | null;
    whatsapp_normalized: string | null; whatsapp_raw: string | null;
    status: string; created_at: string;
  }>).map((l) => ({
    leadId: l.id,
    name: l.name,
    phone: l.whatsapp_normalized ?? l.whatsapp_raw,
    email: l.email,
    status: l.status,
    createdAt: l.created_at,
  }));
}
