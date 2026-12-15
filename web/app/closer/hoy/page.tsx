import Link from "next/link";
import { redirect } from "next/navigation";
import { requireRoleWithImpersonation } from "@/lib/rbac";
import { auth } from "@/lib/auth";
import { getCloserHoy, type HoyItem } from "@/lib/closer-hoy";
import { getGuionTexto } from "@/lib/closer-guion-store";
import { GuionLlamada } from "@/components/closer/GuionLlamada";

export const metadata = { title: "Hoy · Closer" };
export const dynamic = "force-dynamic";

/**
 * /closer/hoy (Gelfis 2026-12-12) — a quién llamar en este bloque, en
 * orden, con lo necesario para la llamada sin abrir la ficha.
 */
export default async function CloserHoyPage() {
  const session = await requireRoleWithImpersonation(["closer", "admin", "superadmin"], "closer");
  if (session.user.role !== "closer") redirect("/admin");

  const realRole = ((await auth())?.user as { role?: string } | undefined)?.role;
  const esAdmin = realRole === "admin" || realRole === "superadmin";

  const [d, guion] = await Promise.all([
    getCloserHoy(session.user.id),
    esAdmin ? getGuionTexto().then((g) => g.texto) : Promise.resolve(""),
  ]);
  const pendientes = d.llamar.length + d.seguimiento.length + d.postTrial.length + d.rescate.length;
  const hoyTxt = new Date().toLocaleDateString("es-ES", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long" });

  const grupos: Array<{ titulo: string; ayuda: string; items: HoyItem[] }> = [
    { titulo: "1 · Llamar hoy", ayuda: "Asistieron a su clase hace menos de 48 horas y nadie los ha llamado. Empieza aquí.", items: d.llamar },
    { titulo: "2 · Seguimientos", ayuda: "Ya hablaste con ellos: su fecha pactada llegó o su bono sigue vivo.", items: d.seguimiento },
    { titulo: "3 · Se están enfriando", ayuda: "Asistieron hace 2 a 7 días y ningún closer los ha contactado.", items: d.postTrial },
    { titulo: "4 · Rescatar", ayuda: "No se presentaron a su clase en las últimas 48 horas. Ofréceles reagendar.", items: d.rescate },
  ];

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">Hoy</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 first-letter:uppercase">{hoyTxt}</p>
          </div>
          {esAdmin && <GuionLlamada texto={guion} puedeEditar />}
        </div>
        <dl className="grid grid-cols-3 gap-2 text-center">
          <Stat k="Por llamar" v={pendientes} />
          <Stat k="Contactados hoy" v={d.hechosHoy} />
          <Stat k="Contestaron" v={d.contestaronHoy} />
        </dl>
      </header>

      {pendientes === 0 && (
        <p className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
          Nada urgente ahora mismo. Si te queda tiempo, trabaja los antiguos en{" "}
          <Link href="/closer/urgentes" className="text-brand-600 underline">Mis Leads</Link>.
        </p>
      )}

      {grupos.filter((g) => g.items.length > 0).map((g) => (
        <section key={g.titulo} className="space-y-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {g.titulo} <span className="font-normal text-slate-500 dark:text-slate-400">({g.items.length})</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{g.ayuda}</p>
          </div>
          <ul className="space-y-2">
            {g.items.map((it) => <Card key={it.leadId} it={it} />)}
          </ul>
        </section>
      ))}

      <p className="text-center text-xs text-slate-500 dark:text-slate-400">
        No-shows antiguos, backlog y leads que lleva otro closer están en{" "}
        <Link href="/closer/urgentes" className="text-brand-600 underline">Mis Leads</Link>.
      </p>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: number }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
      <dd className="text-xl font-bold tabular-nums text-slate-900 dark:text-slate-50">{v}</dd>
      <dt className="text-xs text-slate-500 dark:text-slate-400">{k}</dt>
    </div>
  );
}

const fmt = (iso: string) => new Date(iso).toLocaleString("es-ES", {
  timeZone: "Europe/Berlin", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

function restante(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

function Card({ it }: { it: HoyItem }) {
  const tel = it.whatsapp ? it.whatsapp.replace(/[^\d+]/g, "") : null;
  const chip = "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";
  return (
    <li className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link href={`/closer/leads/${it.leadId}`} className="font-semibold text-slate-900 dark:text-slate-100 hover:underline">
          {it.nombre}
        </Link>
        {it.nivel && <span className={`${chip} bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700`}>Formulario: {it.nivel}</span>}
        {it.bonoRestanteMs !== null && (
          <span className={`${chip} ${it.bonoRestanteMs < 6 * 3_600_000
            ? "bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30"
            : "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30"}`}>
            🎁 Bono: quedan {restante(it.bonoRestanteMs)}
          </span>
        )}
        {it.seguimientoAt && <span className={`${chip} bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/30`}>📆 Pactado: {fmt(it.seguimientoAt)}</span>}
        {it.duenoNombre && <span className={`${chip} bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-500/30`}>De {it.duenoNombre}</span>}
      </div>

      <dl className="space-y-1 text-sm text-slate-700 dark:text-slate-300">
        {(it.claseAt || it.profe) && (
          <Row k={it.tramo === "no_show" ? "No asistió" : "Clase"} v={[it.claseAt ? fmt(it.claseAt) : null, it.profe ? `con ${it.profe}` : null].filter(Boolean).join(" · ")} />
        )}
        <Row k="Oferta" v={it.oferta ?? "Sin enlace enviado todavía"} muted={!it.oferta} />
        {it.notaProfe && <Row k="Nota del profe" v={it.notaProfe} clamp />}
        <Row
          k="Último intento"
          v={it.ultimaAccion
            ? `${it.ultimaAccion.quien}: ${it.ultimaAccion.resultado}${it.ultimaAccion.objecion ? ` · objeción: ${it.ultimaAccion.objecion}` : ""} · ${fmt(it.ultimaAccion.at)}`
            : "Ningún closer lo ha llamado"}
          muted={!it.ultimaAccion}
        />
      </dl>

      <div className="flex flex-wrap gap-2 pt-1">
        {tel && (
          <a href={`tel:${tel}`} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
            Llamar {it.whatsapp}
          </a>
        )}
        {tel && (
          <a href={`https://wa.me/${tel.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer"
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
            WhatsApp
          </a>
        )}
        <Link href={`/closer/leads/${it.leadId}`}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
          Abrir ficha y registrar
        </Link>
      </div>
    </li>
  );
}

function Row({ k, v, muted, clamp }: { k: string; v: string; muted?: boolean; clamp?: boolean }) {
  return (
    <div className="flex gap-2">
      <dt className="w-28 shrink-0 text-xs text-slate-500 dark:text-slate-400 pt-0.5">{k}</dt>
      <dd className={`min-w-0 ${muted ? "text-slate-400 dark:text-slate-500" : ""} ${clamp ? "line-clamp-3" : ""}`}>{v}</dd>
    </div>
  );
}
