import { describe, it, expect } from "vitest";
import { estadoPorPausas, type Pausa } from "./pausas-rules";

const p = (started_on: string, ended_on: string | null, por_academia = false): Pausa => ({ id: started_on, started_on, ended_on, por_academia });
const est = (pausas: Pausa[], hoy: string, conClausula = true) => estadoPorPausas({ conClausula, pausas, hoy });

describe("garantía y pausas", () => {
  it("se pierde justo al cumplir 30 días", () => {
    expect(est([p("2027-01-01", null)], "2027-01-30").estado).toBe("en_pausa");
    expect(est([p("2027-01-01", null)], "2027-01-31")).toMatchObject({ estado: "perdida", dias: 30, limite: "2027-01-31" });
  });
  it("una pausa corta terminada la conserva y varias cortas no se suman", () => {
    expect(est([p("2027-01-01", "2027-01-21"), p("2027-03-01", "2027-03-21")], "2027-06-01").estado).toBe("conserva");
  });
  it("una pausa larga ya terminada sigue contando", () => {
    expect(est([p("2027-01-01", "2027-02-15")], "2027-06-01").estado).toBe("perdida");
  });
  it("no cuenta la causada por la academia ni los contratos anteriores", () => {
    expect(est([p("2027-01-01", "2027-02-15", true)], "2027-06-01").estado).toBe("conserva");
    expect(est([p("2027-01-01", null)], "2027-06-01", false).estado).toBe("sin_clausula");
  });
});
