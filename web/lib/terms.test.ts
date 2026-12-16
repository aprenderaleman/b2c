import { describe, it, expect } from "vitest";
import { pausaAnulaGarantia } from "./terms";

describe("cláusula de pausas de la Garantía de Nivel", () => {
  it("sin activar no cambia ningún certificado", () => {
    expect(pausaAnulaGarantia("2027-05-01", null)).toBe(false);
  });
  it("solo para inscripciones desde la fecha", () => {
    expect(pausaAnulaGarantia("2026-12-17", "2026-12-18")).toBe(false);
    expect(pausaAnulaGarantia("2026-12-18", "2026-12-18")).toBe(true);
    expect(pausaAnulaGarantia(new Date("2027-01-05T10:00:00Z"), "2026-12-18")).toBe(true);
  });
});
