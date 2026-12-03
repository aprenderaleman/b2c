import Link from "next/link";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { supabaseAdmin } from "@/lib/supabase";
import { getTeacherCommission } from "@/lib/teacher-commission";
import { ChangePasswordCard } from "@/components/account/ChangePasswordCard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mi perfil · Aprender-Aleman.de" };

/** Perfil del profesor (Gelfis 2026-10-29): datos de la cuenta +
 *  cambio de contraseña self-service. Desde 2026-12-03 también sus
 *  condiciones: tarifa por clase y comisión por conversión. */
export default async function TeacherProfilePage() {
  const session = await requireRoleWithImpersonation(
    ["teacher", "admin", "superadmin"],
    "teacher",
  );

  return (
    <main className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Mi perfil</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {session.user.name} · <code>{session.user.email}</code>
        </p>
      </header>
      <ConditionsCard userId={session.user.id} />
      <ChangePasswordCard />
    </main>
  );
}

const eur = (cents: number) =>
  (cents / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: cents % 100 ? 2 : 0 });

async function ConditionsCard({ userId }: { userId: string }) {
  const [{ data: t }, commission] = await Promise.all([
    supabaseAdmin().from("teachers").select("rate_individual_cents, rate_group_cents").eq("user_id", userId).maybeSingle(),
    getTeacherCommission(userId),
  ]);
  const rates = t as { rate_individual_cents: number | null; rate_group_cents: number | null } | null;
  const ind = rates?.rate_individual_cents ?? 0;
  const grp = rates?.rate_group_cents ?? 0;

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Mis condiciones</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-slate-500 dark:text-slate-400">Tarifa por clase</dt>
          <dd className="text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
            {ind > 0 ? eur(ind) : "—"}
            {grp > 0 && grp !== ind && (
              <span className="ml-2 text-sm font-normal text-slate-500 dark:text-slate-400">· grupal {eur(grp)}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500 dark:text-slate-400">
            Comisión por conversión{commission.custom ? " (acordada)" : ""}
          </dt>
          <dd className="text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums">{commission.pct} %</dd>
        </div>
      </dl>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        La comisión se aplica sobre cada pago de los alumnos que se inscriben tras tu clase de prueba.
        Ves el detalle mes a mes en{" "}
        <Link href="/profesor/ganancias" className="text-brand-600 dark:text-brand-400 hover:underline">Ganancias</Link>.
      </p>
    </section>
  );
}
