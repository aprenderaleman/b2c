import { supabaseAdmin } from "./supabase";
import { TEST_TEACHER_USER_IDS } from "./chat";

/**
 * Equipo del profe líder (Gelfis 2026-12-02): el líder (teachers.is_lead)
 * ve de cada colega SOLO nombre, email y teléfono — nada de tarifas,
 * dirección, país, datos bancarios ni notas internas de la academia — y
 * puede dejar notas en su perfil.
 *
 * Las notas van a `admin_notes` (target_type "teacher") con el líder como
 * autor, así Gelfis las ve en /admin/profesores/[id] sin nada nuevo. El
 * líder solo ve las notas escritas por profes líderes: las de Gelfis
 * (tarifas, adelantos, acuerdos) nunca le llegan.
 */

export type LeadTeamNote = {
  id:          string;
  author_id:   string | null;
  author_name: string;
  content:     string;
  created_at:  string;
};

export type LeadTeamMember = {
  teacher_id: string;
  name:       string;
  email:      string;
  phone:      string | null;
  since:      string | null;   // fecha de alta en el equipo (approved_at / created_at)
  notes:      LeadTeamNote[];
};

/** teachers.id del usuario si es profe líder; null si no lo es. */
export async function getLeadTeacherId(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin()
    .from("teachers").select("id, is_lead").eq("user_id", userId).maybeSingle();
  const t = data as { id: string; is_lead?: boolean } | null;
  return t?.is_lead ? t.id : null;
}

async function leadUserIds(): Promise<string[]> {
  const { data } = await supabaseAdmin().from("teachers").select("user_id").eq("is_lead", true);
  return ((data ?? []) as Array<{ user_id: string }>).map(r => r.user_id);
}

/** Colegas activos (mismo criterio que la lista de chat del líder). */
export async function listLeadTeam(leadTeacherId: string): Promise<LeadTeamMember[]> {
  const sb = supabaseAdmin();
  const { data } = await sb
    .from("teachers")
    .select("id, user_id, approved_at, created_at, users!inner(full_name, email, phone, active, role)")
    .neq("id", leadTeacherId)
    .eq("active", true)
    .eq("users.active", true);

  type U = { full_name: string | null; email: string; phone: string | null; active: boolean; role: string };
  const rows = ((data ?? []) as Array<{ id: string; user_id: string; approved_at: string | null; created_at: string | null; users: U | U[] }>)
    .map(t => ({ ...t, u: Array.isArray(t.users) ? t.users[0] : t.users }))
    .filter(t => !!t.u && t.u.active && t.u.role === "teacher" && !TEST_TEACHER_USER_IDS.includes(t.user_id));
  if (!rows.length) return [];

  const leads = await leadUserIds();
  const { data: notes } = leads.length
    ? await sb.from("admin_notes")
        .select("id, target_id, author_id, content, created_at, users:author_id(full_name)")
        .eq("target_type", "teacher")
        .in("target_id", rows.map(r => r.id))
        .in("author_id", leads)
        .order("created_at", { ascending: false })
    : { data: [] };

  const byTeacher = new Map<string, LeadTeamNote[]>();
  for (const n of (notes ?? []) as Array<{ id: string; target_id: string; author_id: string | null; content: string; created_at: string;
    users: { full_name: string | null } | Array<{ full_name: string | null }> | null }>) {
    const a = Array.isArray(n.users) ? n.users[0] : n.users;
    const list = byTeacher.get(n.target_id) ?? [];
    list.push({ id: n.id, author_id: n.author_id, author_name: a?.full_name ?? "Profe líder", content: n.content, created_at: n.created_at });
    byTeacher.set(n.target_id, list);
  }

  return rows.map(r => ({
    teacher_id: r.id,
    name:       r.u.full_name ?? "Profesor",
    email:      r.u.email,
    phone:      r.u.phone ?? null,
    since:      r.approved_at ?? r.created_at ?? null,
    notes:      byTeacher.get(r.id) ?? [],
  })).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** ¿Es `teacherId` un colega activo visible para el líder? */
export async function isLeadTeamMember(leadTeacherId: string, teacherId: string): Promise<boolean> {
  return (await listLeadTeam(leadTeacherId)).some(m => m.teacher_id === teacherId);
}

export async function createLeadTeamNote(authorUserId: string, teacherId: string, content: string): Promise<LeadTeamNote> {
  const sb = supabaseAdmin();
  const { data, error } = await sb.from("admin_notes")
    .insert({ target_type: "teacher", target_id: teacherId, author_id: authorUserId, content: content.trim() })
    .select("id, author_id, content, created_at, users:author_id(full_name)")
    .single();
  if (error) throw new Error(error.message);
  const n = data as { id: string; author_id: string | null; content: string; created_at: string;
    users: { full_name: string | null } | Array<{ full_name: string | null }> | null };
  const a = Array.isArray(n.users) ? n.users[0] : n.users;
  return { id: n.id, author_id: n.author_id, author_name: a?.full_name ?? "Profe líder", content: n.content, created_at: n.created_at };
}

/** El líder solo borra sus propias notas sobre profes. */
export async function deleteLeadTeamNote(authorUserId: string, noteId: string): Promise<{ ok: boolean; error?: string }> {
  const sb = supabaseAdmin();
  const { data } = await sb.from("admin_notes").select("author_id, target_type").eq("id", noteId).maybeSingle();
  const n = data as { author_id: string | null; target_type: string } | null;
  if (!n) return { ok: false, error: "not_found" };
  if (n.target_type !== "teacher" || n.author_id !== authorUserId) return { ok: false, error: "forbidden" };
  const { error } = await sb.from("admin_notes").delete().eq("id", noteId);
  return error ? { ok: false, error: error.message } : { ok: true };
}
