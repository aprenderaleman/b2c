/**
 * Pausas y Garantía de Nivel (condiciones v2.2, §6.2 bis; Gelfis
 * 2026-12-16). Archivo PURO: los datos se leen en lib/pausas.ts.
 * De momento solo lo ve el admin: ni profes ni estudiantes.
 */
export const PAUSA_MAX_DIAS = 30;
export const PAUSA_AVISO_DIAS = 23;   // una semana antes

export type Pausa = {
  id: string; started_on: string; ended_on: string | null; por_academia: boolean;
};

export type EstadoPausa = "sin_clausula" | "conserva" | "en_pausa" | "perdida";

/** Días entre dos fechas YYYY-MM-DD. */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta + "T00:00:00Z") - Date.parse(desde + "T00:00:00Z")) / 86_400_000);
}

export function sumarDias(fecha: string, dias: number): string {
  return new Date(Date.parse(fecha + "T00:00:00Z") + dias * 86_400_000).toISOString().slice(0, 10);
}

export function diasPausa(p: Pausa, hoy: string): number {
  return Math.max(0, diasEntre(p.started_on, p.ended_on ?? hoy));
}

export function estadoPorPausas(i: { conClausula: boolean; pausas: Pausa[]; hoy: string }): {
  estado: EstadoPausa; pausa: Pausa | null; dias: number;
  /** Día en que se pierde (o se perdió) la garantía. */
  limite: string | null;
} {
  const cuentan = i.pausas.filter(p => !p.por_academia);
  const larga = cuentan.find(p => diasPausa(p, i.hoy) >= PAUSA_MAX_DIAS) ?? null;
  const abierta = cuentan.find(p => !p.ended_on) ?? null;
  const p = larga ?? abierta;
  const base = { pausa: p, dias: p ? diasPausa(p, i.hoy) : 0, limite: p ? sumarDias(p.started_on, PAUSA_MAX_DIAS) : null };
  if (!i.conClausula) return { estado: "sin_clausula", ...base };
  return { estado: larga ? "perdida" : abierta ? "en_pausa" : "conserva", ...base };
}
