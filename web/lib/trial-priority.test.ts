import { describe, it, expect } from "vitest";
import {
  closeScore, computeCloseRates, hideOutclassedSlots, franjaOfBerlinHour, scoreOf,
  RAMP_UP_ATTENDED, PRIOR_WEIGHT,
} from "./trial-priority";

const NOW = new Date("2026-12-07T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() - n * 86400_000).toISOString();

function fixture(perTeacher: Record<string, { attended: number; converted: number }>) {
  const classes: Parameters<typeof computeCloseRates>[0] = [];
  const leads: Parameters<typeof computeCloseRates>[1] = [];
  let n = 0;
  for (const [teacher, v] of Object.entries(perTeacher)) {
    for (let i = 0; i < v.attended; i++) {
      const id = `l${n++}`;
      classes.push({ id: `c-${id}`, lead_id: id, teacher_id: teacher, status: "completed", scheduled_at: day(10), duration_minutes: 40 });
      leads.push({ id, trial_attended_at: day(10), converted_to_user_id: i < v.converted ? "u" : null });
    }
  }
  return { classes, leads };
}

describe("closeScore", () => {
  it("en rodaje compite con la media", () => {
    expect(closeScore(RAMP_UP_ATTENDED - 1, 5, 0.15)).toBe(0.15);
    expect(closeScore(0, 0, 0.15)).toBe(0.15);
  });
  it("suaviza hacia la media", () => {
    expect(closeScore(40, 10, 0.15)).toBeCloseTo((10 + 0.15 * PRIOR_WEIGHT) / 50);
    expect(closeScore(10, 0, 0.15)).toBeCloseTo(0.075);
  });
});

describe("computeCloseRates", () => {
  it("ordena por tasa y no deja que una muestra pequeña adelante", () => {
    const { classes, leads } = fixture({
      jonathan: { attended: 40, converted: 10 },
      sina:     { attended: 15, converted: 1 },
      suerte:   { attended: 2,  converted: 1 },
    });
    const r = computeCloseRates(classes, leads, NOW);
    expect(r.academyRate).toBeCloseTo(12 / 57);
    expect(scoreOf(r, "jonathan")).toBeGreaterThan(scoreOf(r, "suerte"));
    expect(scoreOf(r, "suerte")).toBe(r.academyRate);
    expect(scoreOf(r, "suerte")).toBeGreaterThan(scoreOf(r, "sina"));
    expect(scoreOf(r, "nuevo")).toBe(r.academyRate);
    expect(r.byTeacher.get("suerte")?.rampUp).toBe(true);
  });

  it("atribuye la asistencia al profe de la última prueba ya empezada", () => {
    const classes = [
      { id: "c1", lead_id: "l1", teacher_id: "a", status: "absent",    scheduled_at: day(20), duration_minutes: 40 },
      { id: "c2", lead_id: "l1", teacher_id: "b", status: "completed", scheduled_at: day(5),  duration_minutes: 40 },
      { id: "c3", lead_id: "l1", teacher_id: "c", status: "cancelled", scheduled_at: day(4),  duration_minutes: 40 },
    ];
    const leads = [{ id: "l1", trial_attended_at: day(3), converted_to_user_id: "u" }];
    const r = computeCloseRates(classes, leads, NOW);
    expect(r.byTeacher.get("b")).toMatchObject({ attended: 1, converted: 1 });
    expect(r.byTeacher.has("a")).toBe(false);
    expect(r.byTeacher.has("c")).toBe(false);
  });

  it("ignora asistencias fuera de la ventana", () => {
    const classes = [{ id: "c1", lead_id: "l1", teacher_id: "a", status: "completed", scheduled_at: day(120), duration_minutes: 40 }];
    const leads = [{ id: "l1", trial_attended_at: day(120), converted_to_user_id: "u" }];
    expect(computeCloseRates(classes, leads, NOW).byTeacher.size).toBe(0);
  });
});

describe("hideOutclassedSlots", () => {
  const s = (id: string, groupKey: string, score: number, proven = true) => ({ id, groupKey, score, proven });
  it("oculta al peor si hay 2 horas claramente mejores en el mismo día y franja", () => {
    const out = hideOutclassedSlots([
      s("j1", "d1|tarde", 0.23), s("j2", "d1|tarde", 0.23), s("x1", "d1|tarde", 0.10),
      s("x2", "d1|noche", 0.10), s("x3", "d2|tarde", 0.10),
    ]);
    expect(out.map(o => o.id)).toEqual(["j1", "j2", "x2", "x3"]);
  });
  it("no oculta con una sola hora mejor ni con diferencia pequeña", () => {
    expect(hideOutclassedSlots([s("j1", "g", 0.23), s("x1", "g", 0.10)])).toHaveLength(2);
    expect(hideOutclassedSlots([s("a", "g", 0.16), s("b", "g", 0.16), s("c", "g", 0.13)])).toHaveLength(3);
  });
});

describe("hideOutclassedSlots · rodaje", () => {
  it("un profe en rodaje no tapa las horas de nadie", () => {
    const s = (id: string, score: number, proven: boolean) => ({ id, groupKey: "g", score, proven });
    const out = hideOutclassedSlots([s("n1", 0.151, false), s("n2", 0.151, false), s("sina", 0.10, true)]);
    expect(out).toHaveLength(3);
  });
});

describe("franjaOfBerlinHour", () => {
  it("corta en 12 y 18", () => {
    expect([8, 11, 12, 17, 18, 22].map(franjaOfBerlinHour)).toEqual(["manana", "manana", "tarde", "tarde", "noche", "noche"]);
  });
});
