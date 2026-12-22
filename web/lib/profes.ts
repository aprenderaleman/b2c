/**
 * Mapping profe slug → teacher_id + display info.
 *
 * Usado por la landing /clase-profe (campaña Meta Reels 2026-08-20) y
 * por /agendar/cuando cuando llega con ?profe=X para forzar la profe
 * concreta en el slot picker y en el book-trial.
 *
 * Añadir profes futuros: extender PROFES_MAP. Cambio de teacher_id
 * (reasignación de cuenta) → actualizar aquí; no persistimos el slug
 * en BD, solo el UUID en classes.teacher_id (fuente de verdad).
 */

// Aracely salió de la academia el 2026-10-05: su slug ya no resuelve y
// /clase-profe?profe=aracely cae a la variante genérica.
export type ProfeSlug = "sabine" | "jonathan" | "thomas" | "simon" | "veronica" | "sina" | "constanza" | "myriam";

export type ProfeInfo = {
  slug:       ProfeSlug;
  teacherId:  string;
  firstName:  string;   // para H1 dinámico + copy
  fullName:   string;
  origin:     "DE" | "AT" | "CH";
  female?:    boolean;  // concordancia del copy ("profesora nativa")
  /** Si su primer hueco está a más de N días, /agendar/cuando abre de entrada
   *  el calendario de todos los profes. Sin valor: solo si no tiene ninguno. */
  abrirTodosTrasDias?: number;
};

export const PROFES_MAP: Record<ProfeSlug, ProfeInfo> = {
  sabine: {
    slug:      "sabine",
    teacherId: "72d93d60-a9b2-43f0-9507-36e8d26da4ed",
    firstName: "Sabine",
    fullName:  "Sabine Arning",
    origin:    "DE",
    female:    true,
  },
  jonathan: {
    slug:      "jonathan",
    teacherId: "468968b1-4c0a-4759-af4e-4f63ac67eabf",
    firstName: "Jonathan",
    fullName:  "Jonathan Weber",
    origin:    "DE",
  },
  thomas: {
    slug:      "thomas",
    teacherId: "481cdbd9-6393-465d-be05-ee2b2e183507",
    firstName: "Thomas",
    fullName:  "Thomas Müller",
    origin:    "DE",
  },
  simon: {
    slug:      "simon",
    teacherId: "42aa943a-d305-420f-83bb-da0f68df6b7f",
    firstName: "Simon",
    fullName:  "Simon Heimler Castro",
    origin:    "DE",
  },
  veronica: {
    slug:      "veronica",
    teacherId: "6b4c894e-05dc-4008-9be9-8fd53767a73a",
    firstName: "Verónica",
    fullName:  "Veronica Fusco",
    origin:    "DE",
    female:    true,
  },
  sina: {
    slug:      "sina",
    teacherId: "1efb3350-efe8-4c5a-b721-d27dc02f44b9",
    firstName: "Sina",
    fullName:  "Sina Hernandez Sepulveda",
    origin:    "DE",
    female:    true,
  },
  constanza: {
    slug:      "constanza",
    teacherId: "2fa58dab-8006-4f25-b866-ba7df87f87e3",
    firstName: "Constanza",
    fullName:  "Constanza Kuch Rojano",
    origin:    "DE",
    female:    true,
  },
  myriam: {
    slug:      "myriam",
    teacherId: "b5469e01-3132-45b4-b832-6f45ad0d3f6b",
    firstName: "Myriam",
    fullName:  "Myriam Hirt",
    origin:    "DE",
    female:    true,
    abrirTodosTrasDias: 3,  // Gelfis 2026-12-22
  },
};

/** Devuelve ProfeInfo si el slug es válido; null para forzar la variante genérica. */
export function resolveProfe(slug: string | null | undefined): ProfeInfo | null {
  if (!slug) return null;
  const norm = slug.toLowerCase().trim();
  if (norm in PROFES_MAP) return PROFES_MAP[norm as ProfeSlug];
  return null;
}

/** Construye el landing_intent que va a leads.landing_intent para reporting. */
export function landingIntentForProfe(profe: ProfeInfo | null): string {
  return profe ? `clase-profe-${profe.slug}` : "clase-profe-generico";
}
