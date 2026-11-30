import { supabaseAdmin } from "./supabase";
import { ensureDirectChat, sendMessage } from "./chat";
import { ACADEMY_CHAT_EMAIL } from "./chat-display";

/**
 * Aviso al profesor líder (Jonathan) cada vez que se aprueba un profe nuevo
 * (Gelfis 2026-11-30): el líder acompaña a cada profe nuevo y agenda con él
 * o ella una primera sesión. Lo escribe Gelfis por el chat de la academia.
 *
 * Se dispara al APROBAR (no al registrarse): antes el profe nuevo no puede
 * entrar y no vería el mensaje del líder. Idempotente por profe: si en ese
 * chat ya se avisó de esa persona, no se repite.
 */

const PHRASE = "Se ha unido al equipo";
const PHRASE_PLURAL = "Se han unido al equipo";

/** Copy aprobado por Gelfis (2026-11-30). Varios nombres = un solo mensaje. */
export function renderLeadTeacherNotice(leadFullName: string | null | undefined, newTeacherNames: string[]): string {
  const first = (leadFullName ?? "").trim().split(/\s+/)[0] || "";
  const names = newTeacherNames.map(n => n.trim()).filter(Boolean);
  const list = names.length <= 1 ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  const many = names.length > 1;
  return [
    `¡Hola${first ? ` ${first}` : ""}! 👋`,
    `${many ? PHRASE_PLURAL : PHRASE} ${list}. ${many ? "Escríbeles" : "Escríbele"} por el chat para agendar la primera sesión contigo. Gracias!`,
  ].join("\n");
}

/** Avisa a cada profe líder activo de la llegada de `newTeacherUserId`. Nunca lanza. */
export async function notifyLeadTeachersOfNewTeacher(newTeacherUserId: string): Promise<{ ok: boolean; sent: number; reason?: string }> {
  const sb = supabaseAdmin();
  const { data: admin } = await sb.from("users").select("id").eq("email", ACADEMY_CHAT_EMAIL).maybeSingle();
  const adminId = (admin as { id: string } | null)?.id;
  if (!adminId) return { ok: false, sent: 0, reason: "academy_user_not_found" };

  const { data: nu } = await sb.from("users").select("full_name, role").eq("id", newTeacherUserId).maybeSingle();
  const newUser = nu as { full_name: string | null; role: string } | null;
  if (!newUser?.full_name) return { ok: false, sent: 0, reason: "teacher_not_found" };
  if (newUser.role !== "teacher") return { ok: false, sent: 0, reason: "not_a_teacher" };

  const { data: leads } = await sb.from("teachers")
    .select("user_id, users!inner(full_name, active, role)")
    .eq("is_lead", true).eq("active", true).eq("users.active", true)
    .neq("user_id", newTeacherUserId);
  let sent = 0;
  for (const l of (leads ?? []) as Array<{ user_id: string; users: unknown }>) {
    const lu = (Array.isArray(l.users) ? l.users[0] : l.users) as { full_name: string | null; role: string } | undefined;
    if (!lu || lu.role !== "teacher" || l.user_id === adminId) continue;
    const chatId = await ensureDirectChat(adminId, l.user_id);
    const { data: prev } = await sb.from("messages").select("id")
      .eq("chat_id", chatId).eq("author_id", adminId).eq("deleted", false)
      .ilike("content", `%${newUser.full_name}%`).limit(1);
    if ((prev ?? []).length > 0) continue;
    const m = await sendMessage({ chatId, authorId: adminId, content: renderLeadTeacherNotice(lu.full_name, [newUser.full_name]) });
    if (m) sent++;
  }
  return { ok: true, sent };
}
