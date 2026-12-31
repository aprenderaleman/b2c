import { requireRole } from "@/lib/rbac";
import { supabaseAdmin } from "@/lib/supabase";
import { signRecordingUrl } from "@/lib/r2";
import { NY_CAMPAIGN, nyPopupEnabled } from "@/lib/ny2027";
import PreviewButton from "./PreviewButton";

export const dynamic = "force-dynamic";
export const metadata = { title: "Año Nuevo 2027 · Admin" };

type Row = {
  id: string; created_at: string; is_test: boolean; consent_publish: boolean;
  rating_academy: number | null; rating_teacher: number | null;
  comment: string | null; audio_url: string | null; audio_seconds: number | null;
  student: { users: { full_name: string | null } | Array<{ full_name: string | null }> } | null;
  teacher: { users: { full_name: string | null } | Array<{ full_name: string | null }> } | null;
};

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const stars = (n: number | null) => (n ? "★".repeat(n) + "☆".repeat(5 - n) : "—");

export default async function AnoNuevoAdminPage() {
  const session = await requireRole(["admin", "superadmin"]);
  const sb = supabaseAdmin();
  const [enabled, enabledTeachers] = await Promise.all([nyPopupEnabled("student"), nyPopupEnabled("teacher")]);

  const { data } = await sb
    .from("student_year_reviews")
    .select(`id, created_at, is_test, consent_publish, rating_academy, rating_teacher, comment, audio_url, audio_seconds,
             student:students(users(full_name)), teacher:teachers(users(full_name))`)
    .eq("campaign", NY_CAMPAIGN)
    .order("created_at", { ascending: false })
    .limit(300);
  const rows = (data ?? []) as unknown as Row[];
  const audios = await Promise.all(rows.map(r => (r.audio_url ? signRecordingUrl(r.audio_url, 3600) : Promise.resolve(null))));

  const real = rows.filter(r => !r.is_test);
  const [{ count: seen }, { count: seenTeachers }] = await Promise.all([
    sb.from("students").select("id", { count: "exact", head: true }).not("onboarding->ny2027_popup", "is", null),
    sb.from("teachers").select("id", { count: "exact", head: true }).not("onboarding->ny2027_popup", "is", null),
  ]);

  const adminFirst = ((session.user as { name?: string | null }).name ?? "").split(/\s+/)[0] || "Eligia";

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Año Nuevo 2027 · Popup y reseñas</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Popup de agradecimiento que cada estudiante ve una sola vez al entrar, con botón para dejar una reseña escrita o en audio.
        </p>
      </header>

      <StatusCard
        title="Estudiantes"
        enabled={enabled}
        seen={seen ?? 0}
        reviews={real.length}
        preview={<PreviewButton audience="student" firstName={adminFirst} />}
      />
      <StatusCard
        title="Profes"
        enabled={enabledTeachers}
        seen={seenTeachers ?? 0}
        reviews={null}
        preview={<PreviewButton audience="teacher" firstName="Sina" />}
      />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Reseñas de estudiantes</h2>
        {rows.length === 0 && <p className="text-sm text-slate-500">Todavía no hay reseñas.</p>}
        {rows.map((r, i) => {
          const st = one(one(r.student)?.users);
          const te = one(one(r.teacher)?.users);
          return (
            <article key={r.id} className="rounded-2xl border border-[#E6DAC5] dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <strong>{r.is_test ? "Prueba (admin)" : st?.full_name ?? "Estudiante"}</strong>
                {te?.full_name && <span className="text-sm text-slate-500">Profe: {te.full_name}</span>}
                <span className="ml-auto text-xs text-slate-500 tabular-nums">
                  {new Date(r.created_at).toLocaleString("es-ES", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <span>Academia: <span className="text-amber-500">{stars(r.rating_academy)}</span></span>
                <span>Profe: <span className="text-amber-500">{stars(r.rating_teacher)}</span></span>
                <span className={r.consent_publish ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500"}>
                  {r.consent_publish ? "✓ Se puede publicar" : "No publicar"}
                </span>
              </div>
              {r.comment && <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed">{r.comment}</p>}
              {audios[i] && (
                <div className="mt-3 flex items-center gap-3">
                  <audio controls preload="none" src={audios[i]!} className="h-10 w-full max-w-md" />
                  {r.audio_seconds && <span className="text-xs text-slate-500 tabular-nums">{Math.floor(r.audio_seconds / 60)}:{String(r.audio_seconds % 60).padStart(2, "0")}</span>}
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}

function StatusCard({
  title, enabled, seen, reviews, preview,
}: {
  title: string; enabled: boolean; seen: number; reviews: number | null; preview: React.ReactNode;
}) {
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-[#E6DAC5] dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="flex-1 min-w-[220px]">
        <p className="text-sm text-slate-500">{title}</p>
        <p className={`mt-1 inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${enabled ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>
          {enabled ? "● Visible" : "● Oculto (pendiente de aprobación)"}
        </p>
        <p className="mt-2 text-xs text-slate-500">
          Lo han visto: <strong className="tabular-nums">{seen}</strong>
          {reviews !== null && <> · Reseñas: <strong className="tabular-nums">{reviews}</strong></>} · Se apaga solo el 31/1/2027.
        </p>
      </div>
      {preview}
    </section>
  );
}
