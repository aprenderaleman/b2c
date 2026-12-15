import { beforeEach, describe, expect, it, vi } from "vitest";

const retrieve = vi.fn(); const update = vi.fn();
vi.mock("./stripe", () => ({ getStripeClient: () => ({ subscriptions: { retrieve, update } }) }));
import { cuotasDelPlan, finDeCuotas, programarFinSuscripcion } from "./subscription-end";

const sec = (iso: string) => Date.parse(iso) / 1000;

describe("cuotasDelPlan", () => {
  it("redondea hacia arriba y no inventa sin datos", () => {
    expect([cuotasDelPlan(32, 8), cuotasDelPlan(32, 6), cuotasDelPlan(32, 12), cuotasDelPlan(92, 8)]).toEqual([4, 6, 3, 12]);
    expect(cuotasDelPlan(32, null)).toBeNull();
    expect(cuotasDelPlan(0, 8)).toBeNull();
  });
});

describe("finDeCuotas", () => {
  it("coincide con las fechas reales puestas en Stripe el 15/12/2026", () => {
    expect(finDeCuotas(1790162371, 4)).toBe(1800703171); // Ana María, 4 cuotas
    expect(finDeCuotas(1788462921, 12)).toBe(1819998921); // Nerea, 12 cuotas
    expect(finDeCuotas(1793302951, 4)).toBe(1803843751); // Tatiane: ancla día 29 → 28 feb
  });
  it("ancla el día 31: usa el último día del mes corto", () => {
    expect(finDeCuotas(sec("2027-01-31T10:00:00Z"), 1)).toBe(sec("2027-02-28T10:00:00Z"));
    expect(finDeCuotas(sec("2027-01-31T10:00:00Z"), 2)).toBe(sec("2027-03-31T10:00:00Z"));
  });
});

describe("programarFinSuscripcion", () => {
  beforeEach(() => { retrieve.mockReset(); update.mockReset(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  const ancla = Math.floor(Date.now() / 1000);

  it("pone la fecha sin prorratear", async () => {
    retrieve.mockResolvedValue({ id: "sub_1", status: "active", cancel_at: null, cancel_at_period_end: false, billing_cycle_anchor: ancla });
    await programarFinSuscripcion({ subscriptionId: "sub_1", cuotas: 4, account: "us" });
    expect(update).toHaveBeenCalledWith("sub_1", { cancel_at: finDeCuotas(ancla, 4), proration_behavior: "none" });
  });
  it("respeta una fecha ya puesta", async () => {
    retrieve.mockResolvedValue({ id: "sub_1", status: "active", cancel_at: 123, cancel_at_period_end: false, billing_cycle_anchor: ancla });
    await programarFinSuscripcion({ subscriptionId: "sub_1", cuotas: 4, account: "us" });
    expect(update).not.toHaveBeenCalled();
  });
  it("un fallo de Stripe no rompe el alta", async () => {
    retrieve.mockRejectedValue(new Error("stripe caído"));
    await expect(programarFinSuscripcion({ subscriptionId: "sub_1", cuotas: 4, account: "us" })).resolves.toBeUndefined();
  });
});
