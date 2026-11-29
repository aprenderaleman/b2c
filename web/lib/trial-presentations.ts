export type LevelBucket = "A0" | "A1" | "A2" | "B1" | "B2" | "C1";

/**
 * Presentaciones de la clase de prueba — propias desde 2026-11-29 (antes
 * Gamma; los enlaces viejos quedan en el historial de git). Contenido en
 * lib/trial-decks.ts, visor en /presentacion/[nivel].
 */
export const LEVEL_PRESENTATION_URL: Record<LevelBucket, string> = {
  A0: "/presentacion/a0",
  A1: "/presentacion/a1",
  A2: "/presentacion/a2",
  B1: "/presentacion/b1",
  B2: "/presentacion/b2",
  C1: "/presentacion/c1",
};

export const LEVEL_OPTIONS: LevelBucket[] = ["A0", "A1", "A2", "B1", "B2", "C1"];
