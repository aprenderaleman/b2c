import { NextResponse } from "next/server";
import { resolveCloserActor } from "@/lib/closer-auth";
import { supabaseAdmin } from "@/lib/supabase";
import { canWorkLead } from "@/lib/closer-alias";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await resolveCloserActor();
  if (!actor) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const closerId = actor.id;
  const { id: leadId } = await params;

  const sb = supabaseAdmin();

  const { data: lead } = await sb
    .from("leads")
    .select("closer_id, qualification_answers")
    .eq("id", leadId)
    .single();

  if (!lead || !(await canWorkLead(closerId, (lead as { closer_id: string | null }).closer_id))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const [teacherNoteResult, lastContactResult] = await Promise.all([
    sb
      .from("lead_timeline")
      .select("content, created_at")
      .eq("lead_id", leadId)
      .eq("author", "teacher")
      .order("created_at", { ascending: false })
      .limit(1),
    sb
      .from("acciones_closer")
      .select("created_at")
      .eq("lead_id", leadId)
      .eq("closer_id", closerId)
      .order("created_at", { ascending: false })
      .limit(1),
  ]);

  return NextResponse.json({
    teacherNote: teacherNoteResult.data?.[0] ?? null,
    qualification: (lead as { qualification_answers: unknown }).qualification_answers ?? null,
    lastContact: lastContactResult.data?.[0]?.created_at ?? null,
  });
}
