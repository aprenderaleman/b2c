import { supabaseAdmin } from "./supabase";
import { sendAcademyWelcomeChat } from "./welcome-chat";
import { getTeacherById } from "./academy";
import { createNotification } from "./notifications";
import { createStudentNotesDoc, getTeacherEmail } from "./google-docs";
import { ensureDirectChat, sendMessage } from "./chat";
import { ACADEMY_CHAT_EMAIL } from "./chat-display";
import { RITMOS } from "./trial-packs";

export type ConversionScenario = "E1" | "E2" | "E3";

type PostConversionOpts = {
  leadId: string;
  studentId: string;
  leadName: string;
  closerId: string | null;
  trialTeacherId: string | null;
  trialAttended: boolean;
  packLabel: string;
};

export function detectScenario(opts: {
  closerId: string | null;
  trialAttended: boolean;
}): ConversionScenario {
  if (!opts.closerId) return "E1";
  if (opts.trialAttended) return "E2";
  return "E3";
}

export async function runPostConversionFlow(opts: PostConversionOpts): Promise<void> {
  const scenario = detectScenario({
    closerId: opts.closerId,
    trialAttended: opts.trialAttended,
  });

  const sb = supabaseAdmin();

  await sb.from("lead_timeline").insert({
    lead_id: opts.leadId,
    type: "conversion",
    author: "system",
    content: `Conversion ${scenario}: ${opts.leadName} se inscribio (${opts.packLabel})`,
    metadata: {
      kind: "post_conversion",
      scenario,
      closer_id: opts.closerId,
      teacher_id: opts.trialTeacherId,
      student_id: opts.studentId,
    },
  });

  switch (scenario) {
    case "E1":
      if (opts.trialTeacherId) {
        await notifyTeacherOfConversion(opts.trialTeacherId, opts.leadName, opts.packLabel, "E1", opts.studentId);
        await setupStudentWithTeacher(sb, opts.studentId, opts.leadName, opts.trialTeacherId, "trial_teacher");
      }
      break;

    case "E2":
      if (opts.trialTeacherId) {
        await notifyTeacherOfConversion(opts.trialTeacherId, opts.leadName, opts.packLabel, "E2", opts.studentId);
        await setupStudentWithTeacher(sb, opts.studentId, opts.leadName, opts.trialTeacherId, "trial_teacher");
      }
      break;

    case "E3":
      await assignBestTeacherToStudent(sb, opts.studentId, opts.leadName, opts.packLabel);
      break;
  }

  // Bienvenida por el chat de la plataforma de parte de Gelfis (2026-10-16),
  // ya con el profesor asignado. Nunca bloquea la conversión.
  try {
    const r = await sendAcademyWelcomeChat(opts.studentId);
    if (!r.ok) console.warn("[post-conversion] welcome chat not sent:", r.reason);
  } catch (e) {
    console.error("[post-conversion] welcome chat failed:", e);
  }
}

async function setupStudentWithTeacher(
  sb: ReturnType<typeof supabaseAdmin>,
  studentId: string,
  studentName: string,
  teacherId: string,
  source: "trial_teacher" | "auto_assigned",
): Promise<void> {
  const deadline = new Date(Date.now() + 24 * 3_600_000).toISOString();

  const { data: student } = await sb
    .from("students")
    .select("current_level")
    .eq("id", studentId)
    .maybeSingle();
  const level = (student as { current_level?: string } | null)?.current_level ?? "A1";

  const teacherEmail = await getTeacherEmail(teacherId);
  const teacher = await getTeacherById(teacherId);
  const teacherName = teacher?.full_name ?? "Profesor";

  const doc = await createStudentNotesDoc(studentName, level ?? "A1", teacherName, teacherEmail);
  const documentUrl = doc?.url ?? null;
  if (!documentUrl) {
    // Sept 2026: 7 alumnos seguidos sin documento porque el fallo era silencioso.
    // Avisar al admin (campana) para que lo cree desde la ficha del alumno.
    console.error(`[post-conversion] documento de apuntes NO creado para ${studentName} (${studentId}) — revisar GOOGLE_SERVICE_ACCOUNT_JSON`);
    const { data: admins } = await sb.from("users").select("id").in("role", ["superadmin", "admin"]).eq("active", true);
    for (const a of (admins ?? []) as Array<{ id: string }>) {
      await createNotification({
        user_id: a.id,
        type: "generic",
        title: `Sin documento de apuntes: ${studentName}`,
        body: "No se pudo crear el Google Doc al convertir (¿GOOGLE_SERVICE_ACCOUNT_JSON caducada?). Créalo desde su ficha.",
        link: `/admin/estudiantes/${studentId}`,
      }).catch(() => null);
    }
  }

  const { data: group } = await sb.from("student_groups").insert({
    name: studentName,
    teacher_id: teacherId,
    class_type: "individual",
    capacity: 1,
    level,
    document_url: documentUrl,
    active: true,
  }).select("id").single();

  if (group) {
    await sb.from("student_group_members").insert({
      group_id: (group as { id: string }).id,
      student_id: studentId,
    });
  }

  const studentUpdate: Record<string, unknown> = {
    teacher_assignment_source: source,
    teacher_assigned_at: new Date().toISOString(),
    teacher_contact_deadline: deadline,
  };
  if (documentUrl) {
    studentUpdate.document_url = documentUrl;
  }
  await sb.from("students").update(studentUpdate).eq("id", studentId);

  // Chat directo profe–alumno desde el momento de la asignación. Antes solo
  // se creaba al reasignar o al agendar la primera clase, así que el profe
  // recibía el aviso "CONTACTA HOY" sin tener por dónde escribir (caso
  // Sina/Doris, 2026-11-19).
  try {
    const { data: stu } = await sb.from("students").select("user_id").eq("id", studentId).maybeSingle();
    const studentUserId = (stu as { user_id?: string } | null)?.user_id;
    if (teacher?.user_id && studentUserId) await ensureDirectChat(teacher.user_id, studentUserId);
  } catch (e) {
    console.error("[post-conversion] chat profe–alumno no creado:", e instanceof Error ? e.message : e);
  }
}

async function notifyTeacherOfConversion(
  teacherId: string,
  leadName: string,
  packLabel: string,
  _scenario: ConversionScenario,
  studentId: string,
): Promise<void> {
  const teacher = await getTeacherById(teacherId);
  if (!teacher) return;

  // Gelfis 2026-12-20: sin comisión en el aviso (el texto del sistema
  // antiguo "50 % de precalificación" confundía a los profes).
  await createNotification({
    user_id: teacher.user_id,
    type: "student_converted",
    title: `${leadName} se inscribio!`,
    body: `${packLabel}. CONTACTA HOY para coordinar horarios.`,
    link: `/profesor/estudiantes/${studentId}`,
  }).catch(e => console.error("[post-conversion] notification failed:", e));

  // Gelfis 2026-12-20: además de la campana, Stiv le escribe por chat.
  await sendTeacherConversionChat(teacher, leadName, packLabel, studentId)
    .catch(e => console.error("[post-conversion] teacher chat failed:", e instanceof Error ? e.message : e));

  // Sin WhatsApp al profe (Gelfis 2026-11-21): con profes y alumnos la
  // comunicación es dentro de la plataforma.
}

function goalLabel(goal: string | null | undefined): string | null {
  if (!goal) return null;
  if (/^[abc][12]$/i.test(goal)) return goal.toUpperCase();
  const t = goal.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * Mensaje de chat de Stiv al profe cuando se le inscribe un alumno.
 * Idempotente: un solo aviso por alumno (marcador en el texto: la ficha).
 */
async function sendTeacherConversionChat(
  teacher: { user_id: string; full_name?: string | null },
  leadName: string,
  packLabel: string,
  studentId: string,
): Promise<void> {
  const sb = supabaseAdmin();
  const { data: admin } = await sb.from("users").select("id").eq("email", ACADEMY_CHAT_EMAIL).maybeSingle();
  const adminId = (admin as { id: string } | null)?.id;
  if (!adminId || adminId === teacher.user_id) return;

  const { data: stu } = await sb.from("students")
    .select("classes_per_month, goal").eq("id", studentId).maybeSingle();
  const st = (stu ?? {}) as { classes_per_month?: number | null; goal?: string | null };

  const ritmoId = packLabel.split("·")[0]?.trim().toLowerCase();
  const ritmo = RITMOS.find(r => r.id === ritmoId);
  const planParts = [
    ritmo ? `Plan ${ritmo.name}` : null,
    st.classes_per_month ? `${st.classes_per_month} clases al mes` : null,
    goalLabel(st.goal) ? `meta ${goalLabel(st.goal)}` : null,
  ].filter(Boolean);

  const baseUrl = (process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de").replace(/\/$/, "");
  const fichaUrl = `${baseUrl}/profesor/estudiantes/${studentId}`;
  const profe = (teacher.full_name ?? "").trim().split(/\s+/)[0] || "";
  const alumno = leadName.trim().split(/\s+/)[0] || leadName;

  const chatId = await ensureDirectChat(teacher.user_id, adminId);
  const { data: prev } = await sb.from("messages").select("id")
    .eq("chat_id", chatId).eq("author_id", adminId).eq("deleted", false)
    .ilike("content", `%${fichaUrl}%`).limit(1);
  if ((prev ?? []).length > 0) return;

  const text = [
    `¡Hola${profe ? ` ${profe}` : ""}! 🎉`,
    ``,
    `${alumno} se acaba de inscribir contigo:`,
    ...(planParts.length ? [`📚 ${planParts.join(" · ")}`] : []),
    ``,
    `Escríbele hoy por aquí para agendar su primera clase 🙌`,
    ``,
    `👉 Su ficha: ${fichaUrl}`,
    ``,
    `— Stiv, Aprender-Aleman.de`,
  ].join("\n");

  await sendMessage({ chatId, authorId: adminId, content: text });
}

async function assignBestTeacherToStudent(
  sb: ReturnType<typeof supabaseAdmin>,
  studentId: string,
  leadName: string,
  packLabel: string,
): Promise<void> {
  const bestTeacherId = await findBestTeacherForStudent(sb);
  if (!bestTeacherId) {
    console.warn("[post-conversion] E3: no active teacher found for auto-assignment");
    return;
  }

  await sb.from("students").update({
    trial_teacher_id: bestTeacherId,
  }).eq("id", studentId);

  await setupStudentWithTeacher(sb, studentId, leadName, bestTeacherId, "auto_assigned");
  await notifyTeacherOfConversion(bestTeacherId, leadName, packLabel, "E3", studentId);
}

async function findBestTeacherForStudent(
  sb: ReturnType<typeof supabaseAdmin>,
): Promise<string | null> {
  const { data: teachers } = await sb
    .from("teachers")
    .select(`
      id,
      users!inner(active),
      student_groups(count)
    `)
    .eq("active", true)
    .eq("accepts_trials", true)
    .eq("users.active", true);

  if (!teachers || teachers.length === 0) return null;

  type TeacherWithCount = {
    id: string;
    student_groups: { count: number }[] | { count: number };
  };

  const ranked = (teachers as unknown as TeacherWithCount[])
    .map(t => {
      const groups = t.student_groups;
      const count = Array.isArray(groups)
        ? (groups[0]?.count ?? 0)
        : (typeof groups === "object" && groups ? groups.count : 0);
      return { id: t.id, studentCount: count };
    })
    .sort((a, b) => a.studentCount - b.studentCount);

  return ranked[0]?.id ?? null;
}
