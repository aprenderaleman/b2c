import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * "No contestó" en un clic (Gelfis 2026-12-14): registra no_contesto con
 * nota estándar y completa la tarea vencida más antigua del lead,
 * adoptándola si era de otro closer.
 */

const actorMock = vi.fn();
const canWorkMock = vi.fn();
const processMock = vi.fn();
const updates: Array<{ table: string; values: unknown }> = [];
let leadRow: { id: string; closer_id: string } | null = null;
let dueTask: { id: string; closer_id: string } | null = null;

vi.mock("@/lib/closer-auth", () => ({ resolveCloserActor: () => actorMock() }));
vi.mock("@/lib/closer-alias", () => ({ canWorkLead: (...a: unknown[]) => canWorkMock(...a) }));
vi.mock("@/lib/closer-action-flow", () => ({ processActionResult: (a: unknown) => processMock(a) }));
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      Object.assign(q, {
        select: chain, eq: chain, is: chain, lte: chain, order: chain, limit: chain,
        single: async () => ({ data: table === "leads" ? leadRow : null }),
        maybeSingle: async () => ({ data: table === "tareas_closer" ? dueTask : null }),
        update: (values: unknown) => { updates.push({ table, values }); return { eq: async () => ({}) }; },
      });
      return q;
    },
  }),
}));

import { POST } from "./route";

const call = () => POST(new Request("http://x", { method: "POST" }), { params: Promise.resolve({ id: "lead-1" }) });

beforeEach(() => {
  actorMock.mockReset(); canWorkMock.mockReset(); processMock.mockReset();
  updates.length = 0;
  leadRow = { id: "lead-1", closer_id: "closer-A" };
  dueTask = null;
  actorMock.mockResolvedValue({ id: "closer-A", name: "Gelfis" });
  canWorkMock.mockResolvedValue(true);
  processMock.mockResolvedValue(undefined);
});

describe("POST /api/closer/leads/[id]/no-contesto", () => {
  it("registra no_contesto con nota estándar y sin tarea", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(processMock).toHaveBeenCalledWith(expect.objectContaining({
      leadId: "lead-1", closerId: "closer-A", resultado: "no_contesto", taskId: null,
    }));
    expect((processMock.mock.calls[0][0] as { nota: string }).nota.length).toBeGreaterThanOrEqual(5);
  });

  it("completa la tarea vencida del lead", async () => {
    dueTask = { id: "task-9", closer_id: "closer-A" };
    await call();
    expect(processMock).toHaveBeenCalledWith(expect.objectContaining({ taskId: "task-9" }));
    expect(updates).toHaveLength(0);
  });

  it("adopta la tarea si era de otro closer", async () => {
    dueTask = { id: "task-9", closer_id: "closer-B" };
    await call();
    expect(updates).toEqual([{ table: "tareas_closer", values: { closer_id: "closer-A" } }]);
    expect(processMock).toHaveBeenCalledWith(expect.objectContaining({ taskId: "task-9" }));
  });

  it("403 si no puede trabajar el lead", async () => {
    canWorkMock.mockResolvedValue(false);
    const res = await call();
    expect(res.status).toBe(403);
    expect(processMock).not.toHaveBeenCalled();
  });

  it("403 sin sesión de closer", async () => {
    actorMock.mockResolvedValue(null);
    expect((await call()).status).toBe(403);
  });
});
