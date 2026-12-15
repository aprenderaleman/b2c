import { supabaseAdmin } from "./supabase";
import { getCloserUrgentes, type CloserUrgenteItem } from "./closer-urgentes";
import { closerFirstNames } from "./closer-alias";
import { GOAL_LABELS, RITMOS, type GoalId } from "./trial-packs";

/**
 * Vista "Hoy" del closer (Gelfis 2026-12-12): la lista corta de a quién
 * llamar en este bloque, en orden, con lo necesario para la llamada sin
 * abrir la ficha. Se deriva de la misma cola de /closer/urgentes (mismas
 * reglas de cartera compartida y de "lo lleva otro closer").
 *
 *   1. llamar      — asistieron hace menos de 48 h y nadie los ha llamado.
 *   2. seguimiento — ya contactados por mí con bono vivo o seguimiento
 *                    pactado que ya llegó.
 *   3. postTrial   — asistieron hace 2–7 días, sin contacto de closer.
 *   4. rescate     — no se presentaron en las últimas 48 h.
 */

export type HoyItem = CloserUrgenteItem & {
  nivel: string | null;
  profe: string | null;
  claseAt: string | null;
  oferta: string | null;
  notaProfe: string | null;
  ultimaAccion: { quien: string; resultado: string; objecion: string | null; at: string } | null;
};

export type CloserHoy = {
  llamar: HoyItem[];
  seguimiento: HoyItem[];
  postTrial: HoyItem[];
  rescate: HoyItem[];
  /** Leads distintos con los que registré una acción hoy (día de Berlín). */
  hechosHoy: number;
  /** De esos, cuántos contestaron. */
  contestaronHoy: number;
};

const RESCATE_MS = 48 * 3_600_000;

const RESULTADO_TXT: Record<string, string> = {
  no_contesto: "no contestó", buzon: "buzón", contactado: "habló", reagendado: "reagendó",
  no_interesado: "no le interesa", enlace_inscripcion: "enlace enviado", venta: "venta",
};

/** Inicio del día actual en Berlín, como instante UTC. */
function berlinDayStart(now = new Date()): Date {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
    .formatToParts(now).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a; }, {});
  const secs = (Number(p.hour) % 24) * 3600 + Number(p.minute) * 60 + Number(p.second);
  return new Date(now.getTime() - secs * 1000 - now.getMilliseconds());
}

export async function getCloserHoy(closerId: string): Promise<CloserHoy> {
  const sb = supabaseAdmin();
  const now = Date.now();
  const d = await getCloserUrgentes(closerId);

  const base = {
    llamar: d.bono,
    seguimiento: d.seguimiento.filter((x) => x.seguimientoAt !== null || x.bonoRestanteMs !== null),
    postTrial: d.postTrial,
    rescate: d.noShows.filter((x) => x.trialAbsentAt && now - new Date(x.trialAbsentAt).getTime() < RESCATE_MS),
  };
  const ids = [...new Set(Object.values(base).flat().map((x) => x.leadId))];

  const nivel = new Map<string, string | null>();
  const clase = new Map<string, { profe: string | null; at: string }>();
  /** Leads con una clase de prueba FUTURA: ya reagendaron, no hay que rescatarlos. */
  const reagendado = new Set<string>();
  const oferta = new Map<string, string>();
  const nota = new Map<string, string>();
  const accion = new Map<string, { closerId: string; resultado: string; objecion: string | null; at: string }>();

  if (ids.length > 0) {
    const [leadsR, clasesR, ofertasR, notasR, accionesR] = await Promise.all([
      sb.from("leads").select("id, german_level").in("id", ids),
      sb.from("classes")
        .select("lead_id, scheduled_at, teacher:teachers!classes_teacher_id_fkey(users(full_name))")
        .in("lead_id", ids).eq("is_trial", true).in("status", ["scheduled", "live", "completed"])
        .order("scheduled_at", { ascending: true }),
      sb.from("ofertas_enviadas")
        .select("lead_id, meta, ritmo, tipo_pago, clases_totales, importe_cents, created_at")
        .in("lead_id", ids).order("created_at", { ascending: true }),
      sb.from("lead_timeline").select("lead_id, content, timestamp")
        .in("lead_id", ids).eq("type", "teacher_note").order("timestamp", { ascending: true }),
      sb.from("acciones_closer").select("lead_id, closer_id, tipo, resultado, objection_chip, created_at")
        .in("lead_id", ids).neq("tipo", "nota").order("created_at", { ascending: true }),
    ]);

    for (const r of (leadsR.data ?? []) as Array<{ id: string; german_level: string | null }>) nivel.set(r.id, r.german_level);

    const flat = <T,>(x: T | T[] | null | undefined): T | null => (!x ? null : Array.isArray(x) ? x[0] ?? null : x);
    for (const r of (clasesR.data ?? []) as unknown as Array<{ lead_id: string; scheduled_at: string; teacher: unknown }>) {
      const t = flat(r.teacher as { users: unknown } | Array<{ users: unknown }>);
      const u = t ? flat(t.users as { full_name: string | null } | Array<{ full_name: string | null }>) : null;
      // La clase que se muestra es la última ya pasada; una futura = reagendó.
      if (new Date(r.scheduled_at).getTime() > now) { reagendado.add(r.lead_id); continue; }
      clase.set(r.lead_id, { profe: (u?.full_name ?? "").trim().split(/\s+/)[0] || null, at: r.scheduled_at });
    }

    for (const r of (ofertasR.data ?? []) as Array<{ lead_id: string; meta: string; ritmo: string | null; tipo_pago: string; clases_totales: number; importe_cents: number }>) {
      const meta = GOAL_LABELS[r.meta as GoalId] ?? r.meta;
      const ritmo = RITMOS.find((x) => x.id === r.ritmo);
      const eur = `${Math.round(r.importe_cents / 100).toLocaleString("es-ES")} €`;
      oferta.set(r.lead_id, ritmo
        ? `${ritmo.name} · ${meta} · ${ritmo.pricePerMonth} €/mes (${eur} en total)`
        : `${meta} · ${r.tipo_pago === "unico" || r.tipo_pago === "single" ? "pago único" : r.tipo_pago} · ${eur}`);
    }

    for (const r of (notasR.data ?? []) as Array<{ lead_id: string; content: string }>) nota.set(r.lead_id, r.content);

    for (const r of (accionesR.data ?? []) as Array<{ lead_id: string; closer_id: string; tipo: string; resultado: string | null; objection_chip: string | null; created_at: string }>) {
      accion.set(r.lead_id, { closerId: r.closer_id, resultado: r.resultado ?? r.tipo, objecion: r.objection_chip, at: r.created_at });
    }
  }

  const nombres = await closerFirstNames([...accion.values()].map((a) => a.closerId));
  const enrich = (x: CloserUrgenteItem): HoyItem => {
    const a = accion.get(x.leadId);
    return {
      ...x,
      nivel: nivel.get(x.leadId) ?? null,
      profe: clase.get(x.leadId)?.profe ?? null,
      claseAt: clase.get(x.leadId)?.at ?? null,
      oferta: oferta.get(x.leadId) ?? null,
      notaProfe: nota.get(x.leadId) ?? null,
      ultimaAccion: a
        ? { quien: a.closerId === closerId ? "Tú" : (nombres.get(a.closerId) ?? "Otro closer"), resultado: RESULTADO_TXT[a.resultado] ?? a.resultado, objecion: a.objecion, at: a.at }
        : null,
    };
  };

  // Lo que ya registré hoy (día de Berlín).
  const { data: hoyRows } = await sb.from("acciones_closer")
    .select("lead_id, tipo, resultado")
    .eq("closer_id", closerId).neq("tipo", "nota")
    .gte("created_at", berlinDayStart().toISOString());
  const hechos = new Set<string>(); const contestaron = new Set<string>();
  for (const r of (hoyRows ?? []) as Array<{ lead_id: string; tipo: string; resultado: string | null }>) {
    hechos.add(r.lead_id);
    if (r.tipo === "contactado" || r.resultado === "contactado" || r.resultado === "venta") contestaron.add(r.lead_id);
  }

  // Llamar hoy: primero el bono que vence antes (ya viene así de la cola).
  return {
    llamar: base.llamar.map(enrich),
    seguimiento: base.seguimiento.map(enrich),
    postTrial: base.postTrial.map(enrich),
    rescate: base.rescate.filter((x) => !reagendado.has(x.leadId)).map(enrich),
    hechosHoy: hechos.size,
    contestaronHoy: contestaron.size,
  };
}
