import { describe, it, expect } from "vitest";
import { RITMOS_EN_VENTA, ONE_TIME_PACKS, GOAL_CLASSES, arranqueNivel, goalLabelFor, oneTimeNameFor } from "./trial-packs";
import { resolveStudentPlan } from "./student-plan";

describe("catálogo de planes", () => {
  it("vende Starter, Viajero, Estándar e Intensivo con sus precios", () => {
    expect(RITMOS_EN_VENTA.map(r => [r.id, r.pricePerMonth, r.classesPerMonth])).toEqual([
      ["starter", 195, 4], ["viajero", 290, 6], ["estandar", 390, 8], ["intensivo", 560, 12],
    ]);
  });
  it("clases por meta y pagos únicos", () => {
    expect(GOAL_CLASSES).toEqual({ a1_a2: 32, b1: 48, b2: 48, c1: 60, fluidez_total: 92 });
    expect(ONE_TIME_PACKS.map(p => p.priceCents / 100)).toEqual([1420, 2060, 2060, 2750, 4120]);
  });
  it("cada combinación da de alta al estudiante con lo que compró", () => {
    for (const r of RITMOS_EN_VENTA) for (const g of r.goals) {
      const p = resolveStudentPlan({ packId: r.id, goalId: g.id, clasesTotales: g.classes, classesPerMonth: r.classesPerMonth });
      expect([p.ritmo, p.goal, p.clasesTotales, p.clasesDesbloqueadas, p.monthlyPriceCents])
        .toEqual([r.id, g.id, g.classes, r.classesPerMonth, r.pricePerMonth * 100]);
    }
  });
});

describe("nivel del plan Arranque Alemania", () => {
  it("A1 si parte de cero, A2 si ya sabe A1", () => {
    expect(["A0", null, "", "unsure"].map(arranqueNivel)).toEqual(["A1", "A1", "A1", "A1"]);
    expect(["A1", "A1.2", "A2", "B1"].map(arranqueNivel)).toEqual(["A2", "A2", "A2", "A2"]);
    expect(goalLabelFor("a1_a2", "A0")).toBe("A1");
    expect(goalLabelFor("b1", "A0")).toBe("B1");
    expect(oneTimeNameFor(ONE_TIME_PACKS[0], "A0")).toBe("A1 Arranque Alemania");
  });
});
