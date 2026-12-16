import { describe, it, expect } from "vitest";
import { RITMOS_EN_VENTA, ONE_TIME_PACKS, GOAL_CLASSES, arranqueNivel, goalLabelFor, oneTimeNameFor, fluidezDisponible } from "./trial-packs";
import { resolveStudentPlan } from "./student-plan";
import { planRouteEs } from "./academy";
import { levelProgressFraction } from "./garantia-rules";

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

describe("Fluidez Total", () => {
  it("solo para quien empieza en el curso A1 o en el A2", () => {
    expect(["A0", "A1", "A1-A2", "A2.1", null, "unsure"].every(fluidezDisponible)).toBe(true);
    expect(["B1", "B2", "B2+", "C1"].some(fluidezDisponible)).toBe(false);
  });
  it("desde cero o A1 hasta B1, desde A2 hasta B2, igual en la oferta y en la ficha", () => {
    expect(goalLabelFor("fluidez_total", "A0")).toBe("Fluidez Total (A0→B1)");
    expect(goalLabelFor("fluidez_total", "A1")).toBe("Fluidez Total (A1→B1)");
    expect(goalLabelFor("fluidez_total", "A1-A2")).toBe("Fluidez Total (A1→B1)");
    expect(goalLabelFor("fluidez_total", "A2.1")).toBe("Fluidez Total (A2→B2)");
    expect(planRouteEs({ current_level: "A1", goal: "fluidez_total", lead_level: "A0" })).toBe("A0 → B1 (Fluidez Total)");
    expect(planRouteEs({ current_level: "A2", goal: "fluidez_total", lead_level: "A2" })).toBe("A2 → B2 (Fluidez Total)");
  });
  it("la garantía mide el tramo correcto para quien entró con A2", () => {
    expect(levelProgressFraction({ goal: "fluidez_total", currentLevel: "A2", consumed: 15, totalClasses: 92, leadLevel: "A2" })).toBeCloseTo(0.489, 2);
  });
});
