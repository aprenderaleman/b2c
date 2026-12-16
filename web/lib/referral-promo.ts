/**
 * Condiciones del programa "Invita a un amigo" según la fecha.
 *
 * Bono de Navidad (Gelfis 2026-12-16): si el amigo se inscribe en
 * diciembre de 2026 (hora de Berlín), +5 clases al que invita y +2 al
 * amigo. Fuera de esas fechas, lo de siempre: +3 / +1.
 *
 * Sin imports de servidor: lo usan también los componentes del cliente.
 */
export type ReferralTerms = {
  referrer: number;            // clases para el estudiante que invita
  friend: number;              // clases para el amigo que se inscribe
  promo: "navidad_2026" | null;
  endsAt: string | null;       // ISO, fin de la promo
  endsLabel: string | null;    // "31 de diciembre"
};

const XMAS_START = Date.parse("2026-11-30T23:00:00Z"); // 1/12/2026 00:00 Berlín (CET)
const XMAS_END   = Date.parse("2026-12-31T23:00:00Z"); // 1/1/2027 00:00 Berlín

export function referralTermsAt(d: Date = new Date()): ReferralTerms {
  const t = d.getTime();
  if (t >= XMAS_START && t < XMAS_END) {
    return { referrer: 5, friend: 2, promo: "navidad_2026", endsAt: new Date(XMAS_END).toISOString(), endsLabel: "31 de diciembre" };
  }
  return { referrer: 3, friend: 1, promo: null, endsAt: null, endsLabel: null };
}

/** Mensaje corto que el estudiante copia y pega para invitar. */
export function referralShareText(link: string, terms: ReferralTerms): string {
  if (terms.promo) {
    return `¡Hola! Estoy aprendiendo alemán con Aprender-Aleman.de y me está encantando. Si te inscribes este mes con mi enlace, te regalan ${terms.friend} clases extra: ${link}`;
  }
  return `¡Estoy aprendiendo alemán en Aprender-Aleman.de y me está yendo genial! 😊 Si te inscribes con mi enlace te regalan una clase: ${link}`;
}
