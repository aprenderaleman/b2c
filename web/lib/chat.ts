import { supabaseAdmin } from "./supabase";
import { chatDisplayName, type ChatViewerRole } from "./chat-display";
import { notifyChatMessageByEmail } from "./chat-email-notify";
import { clubChatHidden, clubChatReadOnly, getClubChatInfo } from "./club-chat";

// =============================================================================
// Types
// =============================================================================

export type ChatType = "direct" | "group";

export type ChatListItem = {
  id:                 string;
  type:               ChatType;
  title:              string;                // computed for direct chats
  last_message_at:    string | null;
  last_message_preview: string | null;
  unread_count:       number;
  other_user_ids:     string[];
  /** Chat del Club ya cerrado: se puede leer, no escribir. */
  read_only?:         boolean;
  /** Chat de grupo de un sábado del Club de conversación. */
  is_club?:           boolean;
};

export type MessageRow = {
  id:                  string;
  chat_id:             string;
  author_id:           string;
  author_name:         string | null;
  author_email:        string;
  content:             string;
  attachments:         Array<{ url: string; name: string; size?: number; content_type?: string }>;
  reply_to_message_id: string | null;
  edited_at:           string | null;
  deleted:             boolean;
  sent_at:             string;
};

// =============================================================================
// Auto-creation: wire chats when classes are scheduled
// =============================================================================

/**
 * For an INDIVIDUAL class: make sure a direct chat between the teacher's
 * user and the student's user exists. Returns the chat id.
 */
export async function ensureDirectChat(
  teacherUserId: string,
  studentUserId: string,
): Promise<string> {
  const sb = supabaseAdmin();

  // Is there already a direct chat where BOTH users are members?
  const { data: existing } = await sb
    .from("chat_participants")
    .select("chat_id, chats!inner(type)")
    .in("user_id", [teacherUserId, studentUserId]);

  if (existing) {
    const counts: Record<string, number> = {};
    for (const r of existing as Array<{ chat_id: string; chats: { type: ChatType } | Array<{ type: ChatType }> }>) {
      const cc = Array.isArray(r.chats) ? r.chats[0] : r.chats;
      if (cc?.type === "direct") {
        counts[r.chat_id] = (counts[r.chat_id] ?? 0) + 1;
      }
    }
    for (const [chatId, n] of Object.entries(counts)) {
      if (n >= 2) return chatId;
    }
  }

  // Create new.
  const { data: chat, error: cErr } = await sb
    .from("chats")
    .insert({ type: "direct" })
    .select("id")
    .single();
  if (cErr || !chat) throw new Error(`chat create failed: ${cErr?.message ?? "unknown"}`);
  const chatId = chat.id as string;

  const { error: pErr } = await sb.from("chat_participants").insert([
    { chat_id: chatId, user_id: teacherUserId },
    { chat_id: chatId, user_id: studentUserId },
  ]);
  if (pErr) {
    await sb.from("chats").delete().eq("id", chatId);
    throw new Error(`chat_participants insert failed: ${pErr.message}`);
  }
  return chatId;
}

/**
 * For a GROUP class: reuse or create one chat per recurring series
 * (parent_class_id). Members = the teacher + every student across every
 * instance of the series. Adding more students to later instances extends
 * the membership.
 */
export async function ensureGroupChat(
  parentClassId: string,
  teacherUserId: string,
  studentUserIds: string[],
  title: string,
): Promise<string> {
  const sb = supabaseAdmin();

  const { data: existing } = await sb
    .from("chats")
    .select("id")
    .eq("class_group_id", parentClassId)
    .maybeSingle();

  let chatId: string;
  if (existing) {
    chatId = (existing as { id: string }).id;
  } else {
    const { data: chat, error: cErr } = await sb
      .from("chats")
      .insert({ type: "group", class_group_id: parentClassId, title })
      .select("id")
      .single();
    if (cErr || !chat) throw new Error(`group chat create failed: ${cErr?.message ?? "unknown"}`);
    chatId = chat.id as string;
  }

  // Upsert every participant (teacher + students). ON CONFLICT DO NOTHING
  // via the primary key (chat_id, user_id).
  const rows = [
    { chat_id: chatId, user_id: teacherUserId },
    ...studentUserIds.map(uid => ({ chat_id: chatId, user_id: uid })),
  ];
  await sb.from("chat_participants").upsert(rows, { onConflict: "chat_id,user_id", ignoreDuplicates: true });

  return chatId;
}

/**
 * Wire chats for a freshly-created class (single or series). Called from
 * the class-create endpoint after class rows + participants exist.
 */
export async function wireChatsForClass(args: {
  classId:        string;              // the parent class id
  type:           "individual" | "group";
  teacherId:      string;
  studentIds:     string[];
  classTitle:     string;
}): Promise<void> {
  const sb = supabaseAdmin();

  // Resolve teacher user_id.
  const { data: t } = await sb
    .from("teachers")
    .select("user_id")
    .eq("id", args.teacherId)
    .maybeSingle();
  const teacherUserId = (t as { user_id: string } | null)?.user_id;
  if (!teacherUserId) return;

  // Resolve every student user_id.
  const { data: students } = await sb
    .from("students")
    .select("user_id")
    .in("id", args.studentIds);
  const studentUserIds = (students ?? []).map(s => (s as { user_id: string }).user_id).filter(Boolean);
  if (studentUserIds.length === 0) return;

  if (args.type === "individual") {
    await ensureDirectChat(teacherUserId, studentUserIds[0]);
  } else {
    await ensureGroupChat(args.classId, teacherUserId, studentUserIds, args.classTitle);
  }
}

// =============================================================================
// Queries for the UI
// =============================================================================

/**
 * Con quién puede hablar un usuario. Estudiantes: SOLO los profesores de
 * sus grupos activos (Gelfis 2026-09-21). Profesores: SOLO sus alumnos
 * activos (Gelfis 2026-10-14). Admins/closers → null (sin restricción). Así un alumno no ve ni escribe a un profe antiguo tras un
 * cambio de profesor, ni a nadie que no le dé clase.
 */
export async function allowedChatCounterparts(userId: string): Promise<Set<string> | null> {
  const sb = supabaseAdmin();
  const first = <T,>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : v ?? undefined);
  const allowed = new Set<string>();

  const { data: student } = await sb.from("students").select("id").eq("user_id", userId).maybeSingle();
  if (student) {
    const { data } = await sb
      .from("student_group_members")
      .select("student_groups!inner(active, teachers!inner(user_id))")
      .eq("student_id", (student as { id: string }).id)
      .eq("student_groups.active", true);
    for (const r of (data ?? []) as Array<{ student_groups: unknown }>) {
      const g = first(r.student_groups as { teachers: unknown } | { teachers: unknown }[]);
      const t = first(g?.teachers as { user_id: string } | { user_id: string }[]);
      if (t?.user_id) allowed.add(t.user_id);
    }
  } else {
    // Profesores (Gelfis 2026-10-14): SOLO sus alumnos activos — los de
    // sus grupos activos, con usuario activo y suscripción activa o en
    // pausa. Así un profe no ve chats ni grupos de alumnos reasignados,
    // dados de baja o de pruebas.
    // Solo usuarios con rol "teacher": los admins también tienen perfil
    // de profesor (dan clases de prueba) y deben ver todo.
    const { data: me } = await sb.from("users").select("role").eq("id", userId).maybeSingle();
    if ((me as { role?: string } | null)?.role !== "teacher") return null;   // admins/closers: sin restricción
    const { data: teacher } = await sb.from("teachers").select("id, is_lead").eq("user_id", userId).maybeSingle();
    if (!teacher) return null;
    const teacherRow = teacher as { id: string; is_lead?: boolean };
    const { data } = await sb
      .from("student_group_members")
      .select("student_id, student_groups!inner(teacher_id, active), students!inner(subscription_status, users!inner(id, active))")
      .eq("student_groups.teacher_id", teacherRow.id)
      .eq("student_groups.active", true)
      .eq("students.users.active", true)
      .in("students.subscription_status", ["active", "paused"]);
    const myStudentIds: string[] = [];
    for (const r of (data ?? []) as Array<{ student_id: string; students: unknown }>) {
      const st = first(r.students as { users: unknown } | { users: unknown }[]);
      const u  = first(st?.users as { id: string } | { id: string }[]);
      if (u?.id) { allowed.add(u.id); myStudentIds.push(r.student_id); }
    }

    // Profes que comparten un alumno activo pueden hablar entre ellos
    // (Gelfis 2026-12-07: Simon y Sina con Saidys — programa + refuerzo).
    if (myStudentIds.length) {
      const { data: co } = await sb
        .from("student_group_members")
        .select("student_groups!inner(active, teachers!inner(user_id, active))")
        .in("student_id", myStudentIds)
        .eq("student_groups.active", true);
      for (const r of (co ?? []) as Array<{ student_groups: unknown }>) {
        const g = first(r.student_groups as { teachers: unknown } | { teachers: unknown }[]);
        const t = first(g?.teachers as { user_id: string; active: boolean } | { user_id: string; active: boolean }[]);
        if (t?.user_id && t.active && t.user_id !== userId) allowed.add(t.user_id);
      }
    }

    // Lead teacher can chat with all other active teachers (Colegas)
    if (teacherRow.is_lead) {
      const { data: otherTeachers } = await sb
        .from("teachers")
        .select("user_id, users!inner(active)")
        .neq("id", teacherRow.id)
        .eq("active", true)
        .eq("users.active", true);
      for (const t of (otherTeachers ?? []) as Array<{ user_id: string }>) {
        allowed.add(t.user_id);
      }
    }

    // Other teachers can chat with lead teachers (for receiving feedback)
    const { data: leadTeachers } = await sb
      .from("teachers")
      .select("user_id")
      .eq("is_lead", true)
      .eq("active", true)
      .neq("user_id", userId);
    for (const lt of (leadTeachers ?? []) as Array<{ user_id: string }>) {
      allowed.add(lt.user_id);
    }
  }

  // La academia (admins) siempre puede hablar con alumnos y profes
  // (Gelfis 2026-10-13: contactos en /admin/chats).
  const { data: admins } = await sb.from("users").select("id").in("role", ["admin", "superadmin"]).eq("active", true);
  for (const a of (admins ?? []) as Array<{ id: string }>) allowed.add(a.id);
  return allowed;
}

/** Participante del chat Y (si es estudiante) todos los demás participantes son sus profes. */
const STAFF_ROLES = new Set(["teacher", "admin", "superadmin"]);

/**
 * Chat de equipo (Gelfis 2026-12-28, "Grupo Jonathan"): grupo sin clase ni
 * Club en el que todos los participantes son profes o admins. Lo crea la
 * academia; basta con estar dentro, aunque los profes no compartan alumnos.
 */
async function isStaffGroupChat(chatId: string): Promise<boolean> {
  const sb = supabaseAdmin();
  const { data: chat } = await sb.from("chats").select("type, class_group_id, club_sesion_id").eq("id", chatId).maybeSingle();
  const c = chat as { type: string; class_group_id: string | null; club_sesion_id: string | null } | null;
  if (!c || c.type !== "group" || c.class_group_id || c.club_sesion_id) return false;
  const { data: parts } = await sb.from("chat_participants").select("users!inner(role)").eq("chat_id", chatId);
  const roles = ((parts ?? []) as Array<{ users: unknown }>).map(p => {
    const u = Array.isArray(p.users) ? p.users[0] : p.users;
    return (u as { role?: string } | undefined)?.role ?? "";
  });
  return roles.length > 1 && roles.every(r => STAFF_ROLES.has(r));
}

export async function canAccessChat(chatId: string, userId: string): Promise<boolean> {
  if (!(await isChatParticipant(chatId, userId))) return false;
  // Club del sábado: profe + alumnos de distintos profes; basta con estar dentro.
  if (await getClubChatInfo(chatId)) return true;
  if (await isStaffGroupChat(chatId)) return true;
  const allowed = await allowedChatCounterparts(userId);
  if (!allowed) return true;
  const sb = supabaseAdmin();
  const { data } = await sb.from("chat_participants").select("user_id").eq("chat_id", chatId);
  const others = ((data ?? []) as Array<{ user_id: string }>).map(p => p.user_id).filter(id => id !== userId);
  return others.length > 0 && others.every(id => allowed.has(id));
}

export async function listChatsForUser(userId: string, viewerRole?: ChatViewerRole): Promise<ChatListItem[]> {
  const sb = supabaseAdmin();
  const allowed = await allowedChatCounterparts(userId);

  const { data: participations } = await sb
    .from("chat_participants")
    .select(`
      chat_id, last_read_at,
      chat:chats!inner(id, type, title, class_group_id, club_sesion_id, last_message_at, created_at, club_sesiones(scheduled_at))
    `)
    .eq("user_id", userId);
  if (!participations) return [];

  type Row = {
    chat_id:       string;
    last_read_at:  string | null;
    chat: {
      id: string; type: ChatType; title: string | null;
      class_group_id: string | null; last_message_at: string | null;
      created_at: string; club_sesion_id: string | null; club_sesiones: unknown;
    } | Array<{
      id: string; type: ChatType; title: string | null;
      class_group_id: string | null; last_message_at: string | null;
      created_at: string; club_sesion_id: string | null; club_sesiones: unknown;
    }>;
  };
  const clubAt = (r: Row): string | null => {
    const chat = Array.isArray(r.chat) ? r.chat[0] : r.chat;
    if (!chat?.club_sesion_id) return null;
    const cs = (Array.isArray(chat.club_sesiones) ? chat.club_sesiones[0] : chat.club_sesiones) as { scheduled_at: string } | undefined;
    return cs?.scheduled_at ?? null;
  };
  // Los chats del Club desaparecen de la lista 8 días después del sábado.
  const rows = (participations as unknown as Row[]).filter(r => { const at = clubAt(r); return !at || !clubChatHidden(at); });

  const chatIds = rows.map(r => r.chat_id);
  if (chatIds.length === 0) return [];

  // Fetch other participants (for direct chats to compute title) + unread counts + preview.
  const { data: allParts } = await sb
    .from("chat_participants")
    .select("chat_id, user_id, users!inner(full_name, email, role)")
    .in("chat_id", chatIds);

  const byChat: Record<string, Array<{ user_id: string; full_name: string | null; email: string; role: string }>> = {};
  for (const p of (allParts ?? []) as Array<{ chat_id: string; user_id: string; users: unknown }>) {
    const u = Array.isArray(p.users) ? p.users[0] : p.users;
    const entry = { user_id: p.user_id, full_name: (u as { full_name: string | null })?.full_name ?? null, email: (u as { email: string })?.email ?? "", role: (u as { role?: string })?.role ?? "" };
    byChat[p.chat_id] ??= [];
    byChat[p.chat_id].push(entry);
  }

  // Last message preview + unread count per chat.
  const { data: lastMessages } = await sb
    .from("messages")
    .select("chat_id, content, attachments, sent_at, author_id, deleted")
    .in("chat_id", chatIds)
    .order("sent_at", { ascending: false });

  const lastByChat: Record<string, { content: string; sent_at: string }> = {};
  for (const m of (lastMessages ?? []) as Array<{ chat_id: string; content: string; attachments: Array<{ content_type?: string }> | null; sent_at: string; deleted: boolean }>) {
    if (m.deleted) continue;
    if (!lastByChat[m.chat_id]) lastByChat[m.chat_id] = { content: m.content?.trim() ? m.content : attachmentPreview(m.attachments), sent_at: m.sent_at };
  }

  const unreadByChat: Record<string, number> = {};
  for (const r of rows) {
    const afterTs = r.last_read_at ?? "1970-01-01T00:00:00Z";
    const count = (lastMessages ?? []).filter(m => {
      const mm = m as { chat_id: string; sent_at: string; author_id: string; deleted: boolean };
      return mm.chat_id === r.chat_id
          && !mm.deleted
          && mm.author_id !== userId
          && mm.sent_at > afterTs;
    }).length;
    unreadByChat[r.chat_id] = count;
  }

  return rows.filter(r => {
    if (!allowed) return true;
    if (clubAt(r)) return true;
    // Chat de equipo: grupo sin clase ni Club, solo profes y admins.
    const ch = Array.isArray(r.chat) ? r.chat[0] : r.chat;
    const ps = byChat[r.chat_id] ?? [];
    if (ch?.type === "group" && !ch.class_group_id && !ch.club_sesion_id && ps.length > 1 && ps.every(p => STAFF_ROLES.has(p.role))) return true;
    const others = (byChat[r.chat_id] ?? []).filter(p => p.user_id !== userId);
    return others.length > 0 && others.every(p => allowed.has(p.user_id));
  }).map(r => {
    const chat = Array.isArray(r.chat) ? r.chat[0] : r.chat;
    const parts = byChat[r.chat_id] ?? [];
    const others = parts.filter(p => p.user_id !== userId);
    const title = chat.type === "direct"
      ? ((others[0] ? chatDisplayName(others[0], viewerRole) : null) ?? others[0]?.email ?? "Conversación")
      : (chat.title ?? "Grupo");
    const lm = lastByChat[r.chat_id];
    return {
      id:                   chat.id,
      type:                 chat.type,
      title,
      last_message_at:      lm?.sent_at ?? chat.last_message_at,
      last_message_preview: lm?.content ?? null,
      unread_count:         unreadByChat[r.chat_id] ?? 0,
      other_user_ids:       others.map(o => o.user_id),
      ...(clubAt(r) ? { is_club: true, read_only: clubChatReadOnly(clubAt(r) as string) } : {}),
    };
  }).sort((a, b) => {
    const ax = a.last_message_at ?? "";
    const bx = b.last_message_at ?? "";
    return bx.localeCompare(ax);
  });
}

export type ColleagueContact = {
  user_id:   string;
  name:      string;
  chat_id:   string | null;
};

/** Chat directo existente del usuario con cada contacto (si lo hay). */
async function mapDirectChats(
  userId: string,
  contactIds: string[],
): Promise<Map<string, string>> {
  const sb = supabaseAdmin();
  const out = new Map<string, string>();
  if (contactIds.length === 0) return out;
  const { data: parts } = await sb
    .from("chat_participants")
    .select("chat_id")
    .eq("user_id", userId);
  const myChatIds = ((parts ?? []) as Array<{ chat_id: string }>).map(p => p.chat_id);
  if (myChatIds.length === 0) return out;
  const { data: otherParts } = await sb
    .from("chat_participants")
    .select("chat_id, user_id, chats!inner(type)")
    .in("chat_id", myChatIds)
    .in("user_id", contactIds);
  for (const p of (otherParts ?? []) as Array<{ chat_id: string; user_id: string; chats: { type: string } | Array<{ type: string }> }>) {
    const ch = Array.isArray(p.chats) ? p.chats[0] : p.chats;
    if (ch?.type === "direct") out.set(p.user_id, p.chat_id);
  }
  return out;
}

/**
 * Cuentas espejo que NO salen como contactos del equipo: la cuenta
 * closer de Gelfis (info@) duplicaba su contacto principal de la
 * academia — Iván veía dos "Gelfis" (2026-11-27).
 */
export const TEAM_CHAT_EXCLUDED_EMAILS = ["info@aprender-aleman.de"];

/** Cuentas de profe de prueba que no salen como colegas (Julia Berger, test). */
export const TEST_TEACHER_USER_IDS = ["2bda539f-058f-46b6-876f-8bf5ddad8508"];

export async function getColleagueContacts(userId: string): Promise<ColleagueContact[]> {
  const sb = supabaseAdmin();

  // Equipo de ventas (Gelfis 2026-11-27): closers y setters tienen
  // contacto directo con los admins (Gelfis) y entre ellos.
  const { data: meRow } = await sb.from("users").select("role").eq("id", userId).maybeSingle();
  const myRole = (meRow as { role?: string } | null)?.role;
  if (myRole === "closer" || myRole === "setter") {
    const { data: team } = await sb
      .from("users")
      .select("id, full_name, email, role")
      .in("role", ["superadmin", "admin", "closer", "setter"])
      .eq("active", true)
      .neq("id", userId);
    const ROLE_LABEL: Record<string, string> = { superadmin: "Academia", admin: "Academia", closer: "Closer", setter: "Setter" };
    const members = ((team ?? []) as Array<{ id: string; full_name: string | null; email: string; role: string }>)
      // Cuentas de prueba y cuentas espejo fuera de la lista de contactos.
      .filter(t => !t.email.toLowerCase().includes("prueba")
                && !TEAM_CHAT_EXCLUDED_EMAILS.includes(t.email.toLowerCase()));
    const chatMap = await mapDirectChats(userId, members.map(m => m.id));
    return members.map(m => ({
      user_id: m.id,
      name: `${m.full_name ?? m.email} · ${ROLE_LABEL[m.role] ?? m.role}`,
      chat_id: chatMap.get(m.id) ?? null,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }

  const { data: teacher } = await sb
    .from("teachers")
    .select("id, is_lead")
    .eq("user_id", userId)
    .maybeSingle();
  if (!teacher || !(teacher as { is_lead?: boolean }).is_lead) return [];

  const { data: others } = await sb
    .from("teachers")
    .select("user_id, users!inner(full_name, active, role)")
    .neq("id", (teacher as { id: string }).id)
    .eq("active", true)
    .eq("users.active", true);

  // Todos los profes activos (Gelfis 2026-11-30: el líder acompaña a cada
  // profe nuevo, así que los ve a todos). Antes era una lista fija de 4
  // nombres y los profes nuevos no aparecían. Fuera: cuentas de prueba y
  // admins con perfil de profe (Gelfis ya sale como contacto de la academia).
  const colleagues = ((others ?? []) as Array<{
    user_id: string; users: { full_name: string | null; active: boolean; role: string } | Array<{ full_name: string | null; active: boolean; role: string }>;
  }>).filter(t => {
    const u = Array.isArray(t.users) ? t.users[0] : t.users;
    return !!u && u.active && u.role === "teacher" && !TEST_TEACHER_USER_IDS.includes(t.user_id);
  });

  const chatByColleague = await mapDirectChats(userId, colleagues.map(c => c.user_id));

  return colleagues.map(c => {
    const u = Array.isArray(c.users) ? c.users[0] : c.users;
    return {
      user_id: c.user_id,
      name:    u?.full_name ?? "Profesor",
      chat_id: chatByColleague.get(c.user_id) ?? null,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export async function isChatParticipant(chatId: string, userId: string): Promise<boolean> {
  const sb = supabaseAdmin();
  const { data } = await sb.from("chat_participants").select("chat_id").eq("chat_id", chatId).eq("user_id", userId).maybeSingle();
  return Boolean(data);
}

export async function listChatMessages(chatId: string, limit = 100, viewerRole?: ChatViewerRole): Promise<MessageRow[]> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("messages")
    .select(`
      id, chat_id, author_id, content, attachments,
      reply_to_message_id, edited_at, deleted, sent_at,
      author:users!inner(full_name, email)
    `)
    .eq("chat_id", chatId)
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  // En el Club se juntan alumnos de distintos profes: solo nombres, nunca correos.
  const hideEmails = viewerRole !== "admin" && viewerRole !== "superadmin" && Boolean(await getClubChatInfo(chatId));

  type Raw = {
    id: string; chat_id: string; author_id: string; content: string;
    attachments: unknown; reply_to_message_id: string | null;
    edited_at: string | null; deleted: boolean; sent_at: string;
    author: { full_name: string | null; email: string } | Array<{ full_name: string | null; email: string }>;
  };

  const out: MessageRow[] = (data as Raw[]).map(m => {
    const a = Array.isArray(m.author) ? m.author[0] : m.author;
    return {
      id:                   m.id,
      chat_id:              m.chat_id,
      author_id:            m.author_id,
      author_name:          a ? chatDisplayName(a, viewerRole) : null,
      author_email:         hideEmails ? "" : (a?.email ?? ""),
      content:              m.content,
      attachments:          Array.isArray(m.attachments) ? (m.attachments as MessageRow["attachments"]) : [],
      reply_to_message_id:  m.reply_to_message_id,
      edited_at:            m.edited_at,
      deleted:              m.deleted,
      sent_at:              m.sent_at,
    };
  });
  // Return oldest first for chronological rendering.
  return out.reverse();
}

export async function sendMessage(args: {
  chatId:    string;
  authorId:  string;
  content:   string;
  attachments?: MessageRow["attachments"];
  replyTo?:  string | null;
  /** Aviso por email a los demás participantes (Gelfis 2026-10-30). Default true; los scripts masivos pueden apagarlo. */
  notifyEmail?: boolean;
}): Promise<MessageRow | null> {
  if (!args.content.trim() && (!args.attachments || args.attachments.length === 0)) {
    return null;
  }
  const club = await getClubChatInfo(args.chatId);
  if (club && clubChatReadOnly(club.scheduledAt)) throw new Error("chat_cerrado");
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("messages")
    .insert({
      chat_id:              args.chatId,
      author_id:            args.authorId,
      content:              args.content,
      attachments:          args.attachments ?? [],
      reply_to_message_id:  args.replyTo ?? null,
    })
    .select("id, chat_id, author_id, content, attachments, reply_to_message_id, edited_at, deleted, sent_at")
    .single();
  if (error || !data) throw new Error(error?.message ?? "insert_failed");

  // Also bump last_read_at for the author so their unread count stays 0.
  await sb
    .from("chat_participants")
    .update({ last_read_at: (data as { sent_at: string }).sent_at })
    .eq("chat_id", args.chatId)
    .eq("user_id", args.authorId);

  // Email breve a los demás participantes (máx. 1 cada 30 min por chat).
  // Nunca bloquea ni rompe el envío del mensaje.
  if (args.notifyEmail !== false) {
    await notifyChatMessageByEmail({
      chatId: args.chatId, messageId: (data as { id: string }).id, authorId: args.authorId,
      content: args.content, attachments: args.attachments ?? [],
    }).catch(e => console.error("[chat] email notify failed:", e));
  }

  return {
    ...(data as Omit<MessageRow, "author_name" | "author_email" | "attachments"> & {
      attachments: unknown;
    }),
    author_name:  null,
    author_email: "",
    attachments:  Array.isArray(data.attachments) ? (data.attachments as MessageRow["attachments"]) : [],
  };
}

export async function markChatRead(chatId: string, userId: string): Promise<void> {
  const sb = supabaseAdmin();
  await sb
    .from("chat_participants")
    .update({ last_read_at: new Date().toISOString() })
    .eq("chat_id", chatId)
    .eq("user_id", userId);
}

/** Vista previa de un mensaje sin texto (solo adjuntos). */
function attachmentPreview(atts: Array<{ content_type?: string }> | null): string {
  const a = (atts ?? [])[0];
  if (!a) return "";
  const t = a.content_type ?? "";
  if (t.startsWith("audio/")) return "🎤 Nota de voz";
  if (t.startsWith("image/")) return "📷 Foto";
  if (t.startsWith("video/")) return "🎬 Video";
  return "📎 Archivo";
}
