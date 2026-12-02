import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * requireTeacherSession (Gelfis 2026-12-02): un admin en "Ver como closer"
 * debe actuar COMO ese closer en las rutas compartidas con el closer. Antes
 * se le trataba como admin y la reagenda tomaba el camino viejo (WhatsApp
 * automático de Stiv, sin caja para copiar).
 */

const authMock = vi.fn();
const impMock = vi.fn();
vi.mock("./auth", () => ({ auth: () => authMock() }));
vi.mock("./impersonation", () => ({ getImpersonation: () => impMock() }));
vi.mock("./academy", () => ({ getTeacherByUserId: vi.fn() }));
vi.mock("./supabase", () => ({ supabaseAdmin: vi.fn() }));

import { requireTeacherSession } from "./teacher-trial-auth";

beforeEach(() => { authMock.mockReset(); impMock.mockReset(); });

describe("requireTeacherSession", () => {
  it("admin en 'Ver como closer' → identidad del closer", async () => {
    authMock.mockResolvedValue({ user: { id: "admin-1", email: "a@x.de", role: "superadmin" } });
    impMock.mockResolvedValue({ target_role: "closer", target_id: "closer-9", target_name: "Iván" });
    const u = await requireTeacherSession({ allowCloser: true });
    expect(u).toEqual({ id: "closer-9", email: "a@x.de", role: "closer" });
  });

  it("admin sin impersonar → sigue siendo admin", async () => {
    authMock.mockResolvedValue({ user: { id: "admin-1", email: "a@x.de", role: "admin" } });
    impMock.mockResolvedValue(null);
    const u = await requireTeacherSession({ allowCloser: true });
    expect(u.role).toBe("admin");
    expect(u.id).toBe("admin-1");
  });

  it("admin en 'Ver como profe' → no se convierte en closer", async () => {
    authMock.mockResolvedValue({ user: { id: "admin-1", email: "a@x.de", role: "admin" } });
    impMock.mockResolvedValue({ target_role: "teacher", target_id: "t-1", target_name: "Sabine" });
    const u = await requireTeacherSession({ allowCloser: true });
    expect(u.role).toBe("admin");
  });

  it("ruta sin allowCloser → nunca adopta al closer", async () => {
    authMock.mockResolvedValue({ user: { id: "admin-1", email: "a@x.de", role: "admin" } });
    impMock.mockResolvedValue({ target_role: "closer", target_id: "closer-9", target_name: "Iván" });
    const u = await requireTeacherSession();
    expect(u.role).toBe("admin");
  });

  it("closer real → su propia identidad", async () => {
    authMock.mockResolvedValue({ user: { id: "closer-9", email: "i@x.de", role: "closer" } });
    const u = await requireTeacherSession({ allowCloser: true });
    expect(u).toMatchObject({ id: "closer-9", role: "closer" });
    expect(impMock).not.toHaveBeenCalled();
  });
});
