import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getImpersonation } from "@/lib/impersonation";
import { supabaseAdmin } from "@/lib/supabase";
import { uploadObject } from "@/lib/r2";
import {
  NY_CAMPAIGN, NY_MAX_AUDIO_BYTES, NY_MAX_AUDIO_SECONDS,
  nyMarkSeen, nyStudentContext,
} from "@/lib/ny2027";

/**
 * POST /api/me/ny2027/review  (multipart/form-data)
 *   rating_academy?  1..5
 *   rating_teacher?  1..5
 *   comment?         texto (máx. 4000)
 *   consent          "1" si autoriza publicarla
 *   audio?           Blob (webm/ogg/mp4), máx. 4 MB / 120 s
 *   audio_seconds?   duración que midió el navegador
 *   preview          "1" → prueba desde /admin/ano-nuevo (se guarda con is_test)
 *
 * Al menos uno de: estrellas, texto o audio.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const stars = (v: FormDataEntryValue | null): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

const EXT: Record<string, string> = {
  "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a",
  "audio/mpeg": "mp3", "audio/aac": "aac", "audio/wav": "wav", "audio/x-m4a": "m4a",
};

export async function POST(req: Request) {
  const session = await auth();
  const user = session?.user as { id: string; role?: string } | undefined;
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "invalid_form" }, { status: 400 }); }

  const preview = form.get("preview") === "1";
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  let studentId: string | null = null;
  let teacherId: string | null = null;

  if (preview) {
    if (!isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  } else {
    if (user.role !== "student" || (await getImpersonation())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const ctx = await nyStudentContext(user.id);
    if (!ctx) return NextResponse.json({ error: "no_student" }, { status: 403 });
    studentId = ctx.studentId;
    teacherId = ctx.teacherId;
  }

  const ratingAcademy = stars(form.get("rating_academy"));
  const ratingTeacher = teacherId || preview ? stars(form.get("rating_teacher")) : null;
  const comment = String(form.get("comment") ?? "").trim().slice(0, 4000) || null;
  const consent = form.get("consent") === "1";
  const audio = form.get("audio");
  const hasAudio = audio instanceof Blob && audio.size > 0;

  if (!ratingAcademy && !ratingTeacher && !comment && !hasAudio) {
    return NextResponse.json({ error: "empty" }, { status: 400 });
  }

  let audioUrl: string | null = null;
  let audioMime: string | null = null;
  let audioSeconds: number | null = null;
  if (hasAudio) {
    const blob = audio as Blob;
    if (blob.size > NY_MAX_AUDIO_BYTES) return NextResponse.json({ error: "audio_too_big" }, { status: 413 });
    audioMime = (blob.type || "audio/webm").split(";")[0].trim().toLowerCase();
    if (!audioMime.startsWith("audio/")) return NextResponse.json({ error: "audio_type" }, { status: 400 });
    const secs = Math.round(Number(form.get("audio_seconds")));
    audioSeconds = Number.isFinite(secs) && secs > 0 ? Math.min(secs, NY_MAX_AUDIO_SECONDS) : null;
    const key = `student-reviews/${NY_CAMPAIGN}/${preview ? "test-" : ""}${randomUUID()}.${EXT[audioMime] ?? "webm"}`;
    const up = await uploadObject(key, Buffer.from(await blob.arrayBuffer()), audioMime);
    if (!up.ok) {
      console.error("[ny2027/review] audio upload failed:", up.error);
      return NextResponse.json({ error: "audio_upload_failed" }, { status: 502 });
    }
    audioUrl = up.url;
  }

  const sb = supabaseAdmin();
  const { error } = await sb.from("student_year_reviews").insert({
    campaign: NY_CAMPAIGN,
    student_id: studentId,
    user_id: user.id,
    teacher_id: teacherId,
    rating_academy: ratingAcademy,
    rating_teacher: ratingTeacher,
    comment,
    audio_url: audioUrl,
    audio_mime: audioMime,
    audio_seconds: audioSeconds,
    consent_publish: consent,
    is_test: preview,
  });
  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "already_sent" }, { status: 409 });
    console.error("[ny2027/review] insert failed:", error);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  if (studentId) await nyMarkSeen(studentId).catch(() => {});
  return NextResponse.json({ ok: true });
}
