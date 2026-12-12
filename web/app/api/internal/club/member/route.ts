import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase";
import { createStudent } from "@/lib/students";
import { sendWelcomeStudentEmail } from "@/lib/email/send";
import { sendClubWelcomeChat } from "@/lib/welcome-chat";
import { createAdminNotification } from "@/lib/admin-notifications";
import { registerBonoPlanClub } from "@/lib/commission-engine";
import { cancelPendingFollowups } from "@/lib/post-trial-followups";

/**
 * POST /api/internal/club/member — alta/baja automática en el Club de
 * conversación desde SCHULE (plan Habla). SCHULE lo llama en cada alta y
 * baja del plan y reintenta cada hora, así que todo es idempotente.
 *
 * Auth: X-Internal-Api-Key = env.B2C_INTERNAL_API_KEY (igual que el
 * resto de /api/internal/*).
 *
 * Body: { email, full_name, action: "activate" | "deactivate", source: "schule-habla" }
 *
 *   activate   · No existe → se crea alumno activo con 0 clases, marcado
 *                conversion_source = 'schule_habla' (migración 175), y se
 *                le envía el correo de bienvenida con acceso. El correo
 *                solo sale al crear: los reintentos no lo duplican.
 *              · Existe → se deja activo (cuenta + plan), sin tocar nada más.
 *   deactivate · Solo desactiva a alumnos con la marca 'schule_habla' y
 *                sin curso propio (clases_totales = 0). Nunca toca a un
 *                alumno de la academia.
 *
 * Responde siempre 200 { ok: true } cuando la petición es válida (con un
 * `result` informativo), para que SCHULE no reintente en bucle.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCE_TAG = "schule_habla";

const Body = z.object({
  email: z.string().trim().toLowerCase().email(),
  full_name: z.string().trim().max(200).optional().default(""),
  action: z.enum(["activate", "deactivate"]),
  source: z.literal("schule-habla"),
});

type StudentRow = { id: string; conversion_source: string | null; clases_totales: number | null; subscription_status: string };
type UserRow = { id: string; role: string; active: boolean; students: StudentRow | StudentRow[] | null };

async function findUser(email: string): Promise<{ user: UserRow; student: StudentRow | null } | null> {
  const { data } = await supabaseAdmin()
    .from("users")
    .select("id, role, active, students(id, conversion_source, clases_totales, subscription_status)")
    .ilike("email", email)
    .maybeSingle();
  if (!data) return null;
  const u = data as UserRow;
  const st = Array.isArray(u.students) ? u.students[0] ?? null : u.students;
  return { user: u, student: st };
}

/**
 * ¿Quién vendió este Plan Club? Se busca el lead por email y la última
 * oferta "plan_club" que le envió un PROFE (últimos 60 días). Si la envió
 * un closer o el estudiante llegó solo, no hay bono. También corta los
 * recordatorios pendientes del lead: ya pagó.
 */
async function attributePlanClubSale(email: string, studentId: string, fullName: string): Promise<{ bonoCents: number } | null> {
  const sb = supabaseAdmin();
  const { data: leads } = await sb.from("leads").select("id, meta").ilike("email", email).order("created_at", { ascending: false }).limit(5);
  const since = new Date(Date.now() - 60 * 24 * 3600_000).toISOString();
  for (const l of (leads ?? []) as Array<{ id: string; meta: Record<string, unknown> | null }>) {
    const { data: tl } = await sb.from("lead_timeline").select("metadata, timestamp")
      .eq("lead_id", l.id).gte("timestamp", since)
      .contains("metadata", { kind: "offer_sent", category: "plan_club" })
      .order("timestamp", { ascending: false }).limit(1);
    const row = (tl ?? [])[0] as { metadata: { teacher_id?: string | null } } | undefined;
    if (!row) continue;

    await cancelPendingFollowups(l.id, "plan_club_paid").catch(() => 0);
    const meta = { ...(l.meta ?? {}) } as Record<string, unknown>;
    delete meta.awaiting_payment_confirmation_since;
    await sb.from("leads").update({ meta }).eq("id", l.id);
    await sb.from("students").update({ lead_id: l.id }).eq("id", studentId);

    const teacherId = row.metadata?.teacher_id ?? null;
    const bonoCents = teacherId ? await registerBonoPlanClub({ teacherId, studentId, studentName: fullName }) : 0;
    await sb.from("lead_timeline").insert({
      lead_id: l.id, type: "agent_note", author: "system",
      content: `🗣️ Pagó el Plan Club (145 €/mes) y ya tiene cuenta en la plataforma${bonoCents ? ` · bono de ${bonoCents / 100} € para el profe que envió el enlace` : ""}`,
      metadata: { kind: "plan_club_paid", student_id: studentId, teacher_id: teacherId, bono_cents: bonoCents },
    });
    return { bonoCents };
  }
  return null;
}

export async function POST(req: NextRequest) {
  const expected = process.env.B2C_INTERNAL_API_KEY;
  if (!expected) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  if (req.headers.get("x-internal-api-key") !== expected) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "bad_request", issues: parsed.error.issues.map(i => i.path.join(".")) }, { status: 400 });
  }
  const { email, full_name, action } = parsed.data;
  const sb = supabaseAdmin();
  const existing = await findUser(email);

  // ─────────────────────────── DEACTIVATE ───────────────────────────
  if (action === "deactivate") {
    if (!existing?.student) return NextResponse.json({ ok: true, result: "not_found" });
    const st = existing.student;
    const creadoPorSchule = st.conversion_source === SOURCE_TAG;
    const tieneCursoPropio = (st.clases_totales ?? 0) > 0;
    if (!creadoPorSchule || tieneCursoPropio) {
      return NextResponse.json({ ok: true, result: "kept_academy_student" });
    }
    if (!existing.user.active && st.subscription_status !== "active") {
      return NextResponse.json({ ok: true, result: "already_inactive" });
    }
    await sb.from("students").update({ subscription_status: "cancelled" }).eq("id", st.id);
    await sb.from("users").update({ active: false }).eq("id", existing.user.id);
    return NextResponse.json({ ok: true, result: "deactivated" });
  }

  // ──────────────────────────── ACTIVATE ────────────────────────────
  if (existing) {
    if (existing.user.role !== "student" || !existing.student) {
      // Email de un profe/admin u otro rol: no se toca.
      return NextResponse.json({ ok: true, result: "not_a_student" });
    }
    const st = existing.student;
    if (existing.user.active && st.subscription_status === "active") {
      return NextResponse.json({ ok: true, result: "already_active" });
    }
    if (!existing.user.active) await sb.from("users").update({ active: true }).eq("id", existing.user.id);
    if (st.subscription_status !== "active") {
      await sb.from("students").update({ subscription_status: "active" }).eq("id", st.id);
    }
    return NextResponse.json({ ok: true, result: "reactivated" });
  }

  // No existe → crear alumno del Club (0 clases) + correo de bienvenida.
  const fullName = full_name || email.split("@")[0];
  let created;
  try {
    created = await createStudent({
      email,
      fullName,
      phone: null,
      language: "es",
      leadId: null,
      currentLevel: "A1",
      goal: null,
      subscriptionType: "monthly_subscription",
      clasesTotales: 0,
      clasesDesbloqueadas: 0,
      classesPerMonth: null,
      monthlyPriceCents: null,
      currency: "EUR",
    });
  } catch (e) {
    // Carrera entre dos llamadas simultáneas: la otra ya lo creó.
    const again = await findUser(email);
    if (again) return NextResponse.json({ ok: true, result: "already_created" });
    console.error("[internal/club/member] create failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "create_failed" }, { status: 500 });
  }

  await sb.from("students").update({ conversion_source: SOURCE_TAG }).eq("id", created.studentId);

  const mail = await sendWelcomeStudentEmail(email, {
    name: fullName.split(/\s+/)[0] || fullName,
    email,
    tempPassword: created.tempPassword,
    platformUrl: process.env.PLATFORM_URL ?? "https://b2c.aprender-aleman.de",
    hansUrl: process.env.HANS_URL ?? "https://hans.aprender-aleman.de",
    schuleUrl: process.env.SCHULE_URL ?? "https://schule.aprender-aleman.de",
    subscriptionLabel: "Plan Club",
    subscriptionDetails: "Club de conversación de los sábados, SCHULE y Hans",
    language: "es",
    clubOnly: true,
  });
  if (!mail.ok) console.error("[internal/club/member] welcome email failed:", mail.error);

  // Plan Club: sin profesor. Su único chat es con Stiv (cuenta de la academia).
  await sendClubWelcomeChat(created.userId, fullName).catch(e => console.error("[internal/club/member] welcome chat failed:", e));
  await createAdminNotification({
    type: "plan_club_alta", severity: "info",
    title: "Nuevo estudiante del Plan Club",
    body: `${fullName} (${email}) entró con el Plan Club (145 €/mes): Club, SCHULE y Hans. Sin clases privadas ni garantía.`,
    action_url: "/admin/estudiantes", dedupeHours: false,
  }).catch(() => null);

  // Bono único de 30 € al profe que le envió el enlace del Plan Club.
  const venta = await attributePlanClubSale(email, created.studentId, fullName)
    .catch(e => { console.error("[internal/club/member] bono failed:", e); return null; });

  return NextResponse.json({ ok: true, result: "created", email_sent: mail.ok, bono_cents: venta?.bonoCents ?? 0 });
}
