/**
 * Chat de grupo del Club de conversación (Gelfis 2026-12-28).
 *
 * Un chat por sábado (club_sesiones): el profe del turno, los alumnos
 * apuntados y la cuenta de la academia (los alumnos la ven como Stiv).
 * syncClubChat() deja los participantes iguales a las inscripciones; se
 * llama al apuntarse/desapuntarse, al cambiar el profe y desde el cron.
 *
 * - Grupo abierto: todos pueden escribir.
 * - Solo lectura desde el lunes 00:00 (sáb 16:00 + 32 h).
 * - Desaparece de la lista de chats 8 días después del sábado.
 * - Los alumnos ven nombres, nunca correos (listChatMessages).
 */
import { supabaseAdmin } from "./supabase";
import { ACADEMY_CHAT_EMAIL } from "./chat-display";

const READ_ONLY_AFTER_MS = 32 * 60 * 60 * 1000;
const HIDE_AFTER_MS = 8 * 24 * 60 * 60 * 1000;

export function clubChatReadOnly(scheduledAt: string, now = new Date()): boolean {
  return now.getTime() >= new Date(scheduledAt).getTime() + READ_ONLY_AFTER_MS;
}

export function clubChatHidden(scheduledAt: string, now = new Date()): boolean {
  return now.getTime() >= new Date(scheduledAt).getTime() + HIDE_AFTER_MS;
}

function clubChatTitle(scheduledAt: string): string {
  const d = new Date(scheduledAt);
  const fecha = new Intl.DateTimeFormat("es", { timeZone: "Europe/Berlin", day: "numeric", month: "short" })
    .format(d).replace(".", "");
  return `Club de conversación · sáb ${fecha}`;
}

/** Datos del Club si el chat es de un sábado del Club; null si es un chat normal. */
export async function getClubChatInfo(chatId: string): Promise<{ sesionId: string; scheduledAt: string } | null> {
  const { data } = await supabaseAdmin().from("chats")
    .select("club_sesion_id, club_sesiones(scheduled_at)").eq("id", chatId).maybeSingle();
  const row = data as { club_sesion_id: string | null; club_sesiones: unknown } | null;
  if (!row?.club_sesion_id) return null;
  const s = (Array.isArray(row.club_sesiones) ? row.club_sesiones[0] : row.club_sesiones) as { scheduled_at: string } | undefined;
  if (!s) return null;
  return { sesionId: row.club_sesion_id, scheduledAt: s.scheduled_at };
}

let _academyId: string | null | undefined;
async function academyUserId(): Promise<string | null> {
  if (_academyId !== undefined) return _academyId;
  const { data } = await supabaseAdmin().from("users").select("id").ilike("email", ACADEMY_CHAT_EMAIL).maybeSingle();
  _academyId = (data as { id: string } | null)?.id ?? null;
  return _academyId;
}

/** Id del chat del sábado (sin crearlo). */
export async function getClubChatId(sesionId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from("chats").select("id").eq("club_sesion_id", sesionId).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

/**
 * Deja el chat del sábado con: profe del turno + alumnos apuntados (activos)
 * + academia. Crea el chat con el primer alumno apuntado. Nunca lanza.
 */
export async function syncClubChat(sesionId: string): Promise<string | null> {
  try {
    const sb = supabaseAdmin();
    const { data: ses } = await sb.from("club_sesiones")
      .select("id, scheduled_at, teacher_id, status").eq("id", sesionId).maybeSingle();
    const sesion = ses as { id: string; scheduled_at: string; teacher_id: string | null; status: string } | null;
    if (!sesion) return null;
    // Un sábado ya cerrado no se toca: el historial se queda como estaba.
    if (clubChatReadOnly(sesion.scheduled_at)) return await getClubChatId(sesionId);

    const { data: ins } = await sb.from("club_inscripciones")
      .select("student:students!inner(user_id, users!inner(active))").eq("sesion_id", sesionId).limit(2000);
    const studentUserIds: string[] = [];
    for (const r of (ins ?? []) as Array<{ student: unknown }>) {
      const st = (Array.isArray(r.student) ? r.student[0] : r.student) as { user_id: string; users: unknown } | undefined;
      const u = st ? ((Array.isArray(st.users) ? st.users[0] : st.users) as { active: boolean } | undefined) : undefined;
      if (st?.user_id && u?.active) studentUserIds.push(st.user_id);
    }

    let chatId = await getClubChatId(sesionId);
    if (!chatId && studentUserIds.length === 0) return null;
    if (!chatId) {
      const { data: created, error } = await sb.from("chats")
        .insert({ type: "group", club_sesion_id: sesionId, title: clubChatTitle(sesion.scheduled_at) })
        .select("id").single();
      if (error || !created) {
        // Carrera con otra petición que lo creó a la vez.
        chatId = await getClubChatId(sesionId);
        if (!chatId) { console.error("[club-chat] no se pudo crear:", error?.message); return null; }
      } else {
        chatId = (created as { id: string }).id;
      }
    }

    const wanted = new Set(studentUserIds);
    if (sesion.teacher_id) {
      const { data: t } = await sb.from("teachers").select("user_id").eq("id", sesion.teacher_id).maybeSingle();
      const tu = (t as { user_id: string } | null)?.user_id;
      if (tu) wanted.add(tu);
    }
    const academy = await academyUserId();
    if (academy) wanted.add(academy);

    const { data: cur } = await sb.from("chat_participants").select("user_id").eq("chat_id", chatId);
    const current = new Set(((cur ?? []) as Array<{ user_id: string }>).map(p => p.user_id));
    const toAdd = [...wanted].filter(id => !current.has(id));
    const toRemove = [...current].filter(id => !wanted.has(id));
    if (toAdd.length) {
      await sb.from("chat_participants")
        .upsert(toAdd.map(user_id => ({ chat_id: chatId, user_id })), { onConflict: "chat_id,user_id", ignoreDuplicates: true });
    }
    if (toRemove.length) {
      await sb.from("chat_participants").delete().eq("chat_id", chatId).in("user_id", toRemove);
    }
    return chatId;
  } catch (e) {
    console.error("[club-chat] sync falló:", e instanceof Error ? e.message : e);
    return null;
  }
}
