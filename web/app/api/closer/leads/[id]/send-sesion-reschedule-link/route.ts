import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { sendSesionRescheduleLinkMessage } from "@/lib/admin-actions";
import { registerContact, actorFromPanelUser } from "@/lib/contacts";
import { resolveCloserActor } from "@/lib/closer-auth";
import { logCloserAction } from "@/lib/closer-actions";

/**
 * POST /api/closer/leads/[id]/send-sesion-reschedule-link
 *
 * Cancela la sesión de plan actual del lead y envía por WhatsApp el
 * enlace a /sesion-plan/funnel para que elija nuevo horario.
 *
 * Accesible por: closer (propio lead), admin, superadmin.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const role = (session.user as { role?: string }).role;
  if (!["closer", "admin", "superadmin"].includes(role ?? "")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { id: leadId } = await params;
  // Closer real o admin en "Ver como closer" → WhatsApp manual (Gelfis
  // 2026-12-02); el contacto cuenta para su atribución.
  const closer = await resolveCloserActor();
  const actorName = closer?.name ?? ((session.user.name ?? session.user.email ?? "closer") as string);

  const result = await sendSesionRescheduleLinkMessage(leadId, { actorName, manualWa: !!closer });
  if (!result.ok) {
    return NextResponse.json({ ok: false, reason: result.reason }, { status: 400 });
  }

  if (closer) {
    await logCloserAction({
      closerId: closer.id, leadId, tipo: "whatsapp",
      contenido: "Enlace de reagenda de la sesión de plan preparado para envío manual por WhatsApp",
      resultado: "reagendado",
    }).catch(() => {});
    return NextResponse.json({ ok: true, pending_manual: true, wa_text: result.waText ?? null, wa_link: result.waLink ?? null });
  }

  await registerContact({
    leadId,
    actor: await actorFromPanelUser({
      id: (session.user as { id: string }).id,
      email: session.user.email,
      role: role ?? "closer",
    }),
    actionType: "agendar_prueba",
    channel: "whatsapp",
    note: "Enlace de reagendar sesión de plan enviado",
  });

  return NextResponse.json({ ok: true });
}
