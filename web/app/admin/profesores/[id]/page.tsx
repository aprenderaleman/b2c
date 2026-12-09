import Link from "next/link";
import { notFound } from "next/navigation";
import { getTeacherById } from "@/lib/academy";
import { ImpersonateButton } from "@/components/admin/ImpersonateButton";
import { EditTeacherButton } from "@/components/admin/EditTeacherButton";
import { AcceptsTrialsToggle } from "./AcceptsTrialsToggle";
import { requireRole } from "@/lib/rbac";
import { listAdminNotes } from "@/lib/admin-notes";
import { NotesCard } from "@/components/admin/NotesCard";
import { NotificationsOptOutToggle } from "@/components/admin/NotificationsOptOutToggle";
import { supabaseAdmin } from "@/lib/supabase";
import { PendingApprovalCard } from "./PendingApprovalCard";
import { AgreementActions } from "./AgreementActions";
import { TeacherMetricsPanel } from "./TeacherMetricsPanel";
import { getClubLiberaciones } from "@/lib/club";
import { getTeacherMetrics, parsePeriod, periodSince } from "@/lib/teacher-metrics";

export const dynamic = "force-dynamic";

export default async function TeacherDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ periodo?: string | string[] }>;
}) {
  const session = await requireRole(["admin", "superadmin"]);
  const { id } = await params;
  const teacher = await getTeacherById(id);
  if (!teacher) notFound();

  // ─── Rendimiento del profe (embudo de pruebas, alumnos, horas, €/h) ──
  // Todas las definiciones viven en lib/teacher-metrics.ts.
  const period = parsePeriod((await searchParams).periodo);
  const metrics = await getTeacherMetrics(id, teacher.user_id, { since: periodSince(period) })
    .catch((e: unknown) => {
      console.error("[admin/profesores] teacher metrics failed:", e instanceof Error ? e.message : e);
      return null;
    });

  const clubLiberaciones = await getClubLiberaciones(id).catch(() => []);
  const [notes, optOutRow, futureClassesRes, reviewsRes] = await Promise.all([
    listAdminNotes("teacher", id),
    supabaseAdmin()
      .from("users")
      .select("notifications_opt_out")
      .eq("id", teacher.user_id)
      .maybeSingle(),
    // Para el warning del modal de edición cuando admin desactive.
    supabaseAdmin()
      .from("classes")
      .select("id", { count: "exact", head: true })
      .eq("teacher_id", id)
      .eq("status", "scheduled")
      .gt("scheduled_at", new Date().toISOString()),
    // Reseñas que apuntan a clases de ESTE profe.
    supabaseAdmin()
      .from("class_reviews")
      .select(`
        id, rating, comment, created_at,
        classes!inner(id, scheduled_at, teacher_id),
        students!inner(users!inner(full_name, email))
      `)
      .eq("classes.teacher_id", id)
      .not("rating", "is", null)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  type RevRow = {
    id: string; rating: number; comment: string | null; created_at: string;
    classes: { scheduled_at: string };
    students: { users: { full_name: string | null; email: string } | Array<{ full_name: string | null; email: string }> }
           | Array<{ users: { full_name: string | null; email: string } | Array<{ full_name: string | null; email: string }> }>;
  };
  const reviews = ((reviewsRes.data ?? []) as unknown as RevRow[]);
  const avgRating = reviews.length > 0
    ? reviews.reduce((a, r) => a + r.rating, 0) / reviews.length
    : 0;
  const scheduledFutureClasses = futureClassesRes.count ?? 0;
  const optOut = Boolean(
    (optOutRow.data as { notifications_opt_out?: boolean } | null)?.notifications_opt_out,
  );

  const waDigits = teacher.phone?.replace(/\D/g, "") ?? "";

  const isPending = teacher.registered_self === true && !teacher.approved_at;
  const agreementRes = await supabaseAdmin().from("teachers")
    .select("agreement_sent_at, agreement_version, agreement_signed_at, onboarding").eq("id", id).maybeSingle();
  const agreement = agreementRes.data as { agreement_sent_at: string | null; agreement_version: string | null; agreement_signed_at: string | null; onboarding: Record<string, string> | null } | null;

  return (
    <main className="space-y-5">
      <Link href="/admin/profesores" className="text-sm text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400">
        ← Volver a profesores
      </Link>

      {isPending && (
        <PendingApprovalCard
          agreementSignedAt={agreement?.agreement_signed_at ?? null}
          teacher={{
            id:                     teacher.id,
            full_name:              teacher.full_name,
            email:                  teacher.email,
            phone:                  teacher.phone,
            address:                teacher.address ?? null,
            country:                teacher.country ?? null,
            languages_spoken:       teacher.languages_spoken,
            specialties:            teacher.specialties,
            levels_taught:          teacher.levels_taught ?? [],
            hourly_rate_group:      teacher.hourly_rate_group ?? null,
            hourly_rate_individual: teacher.hourly_rate_individual ?? null,
            iban:                   teacher.iban ?? null,
            created_at:             teacher.created_at,
          }}
        />
      )}

      <header className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">
              {teacher.full_name || "Profesor sin nombre"}
            </h1>
            <div className="mt-1 flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300 flex-wrap">
              <span className="font-mono">{teacher.email}</span>
              {teacher.phone && (
                <>
                  <span>·</span>
                  <a
                    href={`https://wa.me/${waDigits}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    {teacher.phone}
                  </a>
                </>
              )}
              <span>·</span>
              <span>{teacher.language_preference.toUpperCase()}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {!isPending && (
              <EditTeacherButton teacher={{
                id:                     teacher.id,
                full_name:              teacher.full_name,
                email:                  teacher.email,
                phone:                  teacher.phone,
                language_preference:    teacher.language_preference,
                active:                 teacher.active,
                notifications_opt_out:  optOut,
                bio:                    teacher.bio ?? null,
                languages_spoken:       teacher.languages_spoken ?? [],
                specialties:            teacher.specialties ?? [],
                levels_taught:          teacher.levels_taught ?? [],
                country:                teacher.country ?? null,
                address:                teacher.address ?? null,
                hourly_rate_individual: teacher.hourly_rate_individual != null ? Number(teacher.hourly_rate_individual) : null,
                hourly_rate_group:      teacher.hourly_rate_group      != null ? Number(teacher.hourly_rate_group)      : null,
                currency:               teacher.currency ?? "EUR",
                iban:                   teacher.iban ?? null,
                payment_method:         teacher.payment_method ?? null,
                notes:                  teacher.notes ?? null,
                scheduledFutureClasses,
              }} />
            )}
            <ImpersonateButton
              userId={teacher.user_id}
              userName={teacher.full_name ?? teacher.email}
              role="teacher"
            />
          </div>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Perfil">
          <Kv k="Biografía"      v={teacher.bio ?? "—"} />
          <Kv k="Idiomas"        v={teacher.languages_spoken.join(", ") || "—"} />
          <Kv k="Especialidades" v={teacher.specialties.join(", ") || "—"} />
        </Panel>

        <Panel title="Económico (admin-only)">
          <Kv k="Tarifa por hora" v={teacher.hourly_rate ? `${Number(teacher.hourly_rate).toFixed(2)} ${teacher.currency}` : "—"} />
          <Kv k="Método de pago"  v={teacher.payment_method ?? "—"} />
          <Kv k="Notas"           v={teacher.notes ?? "—"} />
          <Kv k="Firma de la academia" v={agreement?.agreement_signed_at
            ? `Firmado el ${new Date(agreement.agreement_signed_at).toLocaleDateString("es-ES", { timeZone: "Europe/Berlin" })}`
            : "Sin firmar"} />
          <Kv k="Acuerdo de colaboración" v={agreement?.agreement_sent_at
            ? `Enviado el ${new Date(agreement.agreement_sent_at).toLocaleDateString("es-ES", { timeZone: "Europe/Berlin" })} · ${agreement.agreement_version ?? ""}`
            : "No enviado"} />
          <div className="pt-2">
            <AgreementActions teacherId={teacher.id} sent={!!agreement?.agreement_sent_at} signedAt={agreement?.agreement_signed_at ?? null} receivedAt={agreement?.onboarding?.acuerdo ?? null} />
          </div>
        </Panel>
      </div>

      {metrics ? (
        <TeacherMetricsPanel teacherId={teacher.id} period={period} m={metrics} />
      ) : (
        <Panel title="Rendimiento">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No se pudieron calcular las métricas ahora mismo. Recarga la página.
          </p>
        </Panel>
      )}

      {clubLiberaciones.length > 0 && (
        <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
            Club de conversación · sábados que soltó ({clubLiberaciones.length})
          </h2>
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {clubLiberaciones.map(l => (
              <li key={l.id} className="py-2 text-sm">
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  Sábado {new Intl.DateTimeFormat("es", { timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric" }).format(new Date(l.scheduledAt))}
                  <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                    lo soltó el {new Intl.DateTimeFormat("es", { timeZone: "Europe/Berlin", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(l.createdAt))}
                    {l.inscritos > 0 ? ` · ${l.inscritos} alumnos ya confirmados` : ""}
                  </span>
                </p>
                <p className="mt-0.5 text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{l.motivo}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
            Reseñas de alumnos
          </h2>
          {reviews.length > 0 ? (
            <div className="text-sm text-slate-600 dark:text-slate-300">
              <span className="text-amber-400">★</span>{" "}
              <strong className="text-slate-900 dark:text-slate-50">{avgRating.toFixed(2)}</strong>{" "}
              <span className="text-slate-500 dark:text-slate-400">
                · {reviews.length} reseña{reviews.length === 1 ? "" : "s"} reciente{reviews.length === 1 ? "" : "s"}
              </span>
            </div>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">Aún sin reseñas</span>
          )}
        </div>
        {reviews.length > 0 && (
          <ul className="mt-3 space-y-2.5">
            {reviews.map(r => {
              const s = Array.isArray(r.students) ? r.students[0] : r.students;
              const su = Array.isArray(s.users) ? s.users[0] : s.users;
              const when = new Date(r.classes.scheduled_at).toLocaleString("es-ES", {
                timeZone: "Europe/Berlin", day: "2-digit", month: "short", year: "2-digit",
              });
              return (
                <li key={r.id} className="text-sm border-l-2 border-amber-400 pl-3">
                  <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="text-amber-400 leading-none">
                      {"★".repeat(r.rating)}<span className="text-slate-300 dark:text-slate-600">{"★".repeat(5 - r.rating)}</span>
                    </span>
                    <span className="text-xs">
                      {su?.full_name ?? su?.email} · clase del {when}
                    </span>
                  </div>
                  {r.comment && (
                    <p className="mt-1 text-slate-700 dark:text-slate-200 italic">“{r.comment}”</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AcceptsTrialsToggle
        teacherId={teacher.id}
        initialValue={teacher.accepts_trials}
      />

      <NotificationsOptOutToggle
        userId={teacher.user_id}
        initialOptOut={optOut}
        personLabel={teacher.full_name || teacher.email}
      />

      <NotesCard
        targetType="teacher"
        targetId={id}
        initialNotes={notes}
        currentUserId={session.user.id}
        currentRole={session.user.role === "superadmin" ? "superadmin" : "admin"}
      />
    </main>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Kv({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1 text-sm">
      <span className="text-slate-500 dark:text-slate-400">{k}</span>
      <span className="text-slate-900 dark:text-slate-100 text-right break-all">{v}</span>
    </div>
  );
}
