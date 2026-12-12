import { describe, expect, it } from "vitest";
import {
  canJoinClub, canLeaveClub, clubClassesForMonths, clubClassesForPlan, clubCutoffIso, clubStartIso, nextClubStarts, planMonths, planWithClubText,
} from "./club-rules";

describe("club-rules", () => {
  it("la clase es el sábado a las 16:00 de Berlín (invierno y verano)", () => {
    expect(clubStartIso("2026-12-12")).toBe("2026-12-12T15:00:00.000Z"); // CET, UTC+1
    expect(clubStartIso("2027-06-12")).toBe("2027-06-12T14:00:00.000Z"); // CEST, UTC+2
  });

  it("desde un miércoles, el primer sábado es el de esa semana", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    expect(nextClubStarts(now, 3)).toEqual([
      "2026-12-12T15:00:00.000Z",
      "2026-12-19T15:00:00.000Z",
      "2026-12-26T15:00:00.000Z",
    ]);
  });

  it("el sábado durante la clase sigue contando; al terminar pasa al siguiente", () => {
    expect(nextClubStarts(new Date("2026-12-12T15:30:00Z"), 1)).toEqual(["2026-12-12T15:00:00.000Z"]);
    expect(nextClubStarts(new Date("2026-12-12T15:51:00Z"), 1)).toEqual(["2026-12-19T15:00:00.000Z"]);
  });

  it("domingo tarde en Berlín (ya lunes en UTC no) apunta al sábado siguiente", () => {
    expect(nextClubStarts(new Date("2026-12-13T22:30:00Z"), 1)).toEqual(["2026-12-19T15:00:00.000Z"]);
  });

  it("el límite para desapuntarse es el viernes a las 18:00 de Berlín", () => {
    const start = clubStartIso("2026-12-12");
    expect(clubCutoffIso(start)).toBe("2026-12-11T17:00:00.000Z");
    expect(canLeaveClub(new Date("2026-12-11T16:59:00Z"), start)).toBe(true);
    expect(canLeaveClub(new Date("2026-12-11T17:00:00Z"), start)).toBe(false);
  });

  it("puede apuntarse hasta que empieza la clase", () => {
    const start = clubStartIso("2026-12-12");
    expect(canJoinClub(new Date("2026-12-12T14:59:00Z"), start)).toBe(true);
    expect(canJoinClub(new Date("2026-12-12T15:00:00Z"), start)).toBe(false);
  });

  it("clases grupales del plan: 4 por mes", () => {
    expect(planMonths(92, 8)).toBe(12);
    expect(clubClassesForMonths(planMonths(92, 8))).toBe(48);
    expect(planMonths(32, 6)).toBe(6);
    expect(clubClassesForMonths(6)).toBe(24);
    expect(clubClassesForMonths(null)).toBe(0);
    expect(planMonths(null, 8)).toBeNull();
  });

  it("clases del Club fijas por plan", () => {
    expect(clubClassesForPlan(32)).toBe(16);
    expect(clubClassesForPlan(48)).toBe(24);
    expect(clubClassesForPlan(92)).toBe(48);
    expect(clubClassesForPlan(0)).toBe(0);
    expect(clubClassesForPlan(null)).toBe(0);
  });

  it("texto del plan con el club para la pantalla de pago", () => {
    expect(planWithClubText(92, 8)).toBe("8 clases privadas/mes + Club de conversación los sábados · 140 clases en total (92 privadas + 48 del Club)");
    // El Viajero NO suma más: el número es fijo por plan (ritmo Estándar).
    expect(planWithClubText(32, 6)).toBe("6 clases privadas/mes + Club de conversación los sábados · 48 clases en total (32 privadas + 16 del Club)");
    expect(planWithClubText(32, 12)).toBe("12 clases privadas/mes + Club de conversación los sábados · 48 clases en total (32 privadas + 16 del Club)");
    expect(planWithClubText(24, null)).toBeNull();
  });
});
