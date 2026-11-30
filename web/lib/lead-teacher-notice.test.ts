import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabaseAdmin: () => { throw new Error("sin BD en este test"); } }));
vi.mock("./chat", () => ({ ensureDirectChat: vi.fn(), sendMessage: vi.fn() }));

import { renderLeadTeacherNotice } from "./lead-teacher-notice";

describe("renderLeadTeacherNotice", () => {
  it("un profe nuevo: copy aprobado por Gelfis", () => {
    expect(renderLeadTeacherNotice("Jonathan Weber", ["Anja Kathrin Zipfel"])).toBe(
      "¡Hola Jonathan! 👋\nSe ha unido al equipo Anja Kathrin Zipfel. Escríbele por el chat para agendar la primera sesión contigo. Gracias!",
    );
  });
  it("varios profes: un solo mensaje en plural", () => {
    expect(renderLeadTeacherNotice("Jonathan Weber", ["Anja Kathrin Zipfel", "Antonio Palumbo", "Constanza Kuch Rojano", "Marlene Kirchner"])).toBe(
      "¡Hola Jonathan! 👋\nSe han unido al equipo Anja Kathrin Zipfel, Antonio Palumbo, Constanza Kuch Rojano y Marlene Kirchner. Escríbeles por el chat para agendar la primera sesión contigo. Gracias!",
    );
  });
  it("sin nombre del líder sigue siendo legible", () => {
    expect(renderLeadTeacherNotice(null, ["Ana"]).startsWith("¡Hola! 👋\n")).toBe(true);
  });
});
