import type { Role } from "@/lib/rbac";

/**
 * Single source of truth for app navigation. Each role has its own
 * ordered list; the sidebar (desktop) renders all of them, the mobile
 * bottom bar renders the first 4, and the "More" drawer renders the rest.
 *
 * Icons are rendered via lucide-react in the nav components — we keep
 * just the name here so this file stays serializable.
 */

export type NavItem = {
  label:    string;
  href:     string;
  icon:     NavIconKey;          // lucide icon name (see NavIcon)
  priority: number;              // lower = shows first in bottom bar
  external?: boolean;            // true → opens in new tab via plain <a>
};

export type NavIconKey =
  | "home"
  | "users"
  | "userCheck"
  | "graduationCap"
  | "calendarDays"
  | "wallet"
  | "barChart3"
  | "messageCircle"
  | "bookOpen"
  | "clock"
  | "fileText"
  | "folder"
  | "award"
  | "userCircle"
  | "video"
  | "star"
  | "trendingUp"
  | "heart"
  | "refreshCw";

export const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  superadmin: adminItems(),
  admin:      adminItems(),
  teacher: [
    { label: "Hoy",              href: "/profesor",                 icon: "home",           priority: 1 },
    { label: "Calendario",       href: "/profesor/calendario",      icon: "calendarDays",   priority: 1.5 },
    { label: "Mis clases",       href: "/profesor/clases",          icon: "calendarDays",   priority: 2 },
    { label: "Clases de prueba", href: "/profesor/clasedeprueba",   icon: "userCheck",      priority: 2.5 },
    { label: "Club del sábado",  href: "/profesor/club",            icon: "users",          priority: 2.6 },
    // "Mis leads" oculto (Gelfis 2026-10-07, simplificación del panel).
    { label: "Estudiantes",      href: "/profesor/estudiantes",     icon: "graduationCap",  priority: 3 },
    // "Grupos" visible (Simon 2026-10-22: dúos/tríos se agendan desde aquí).
    { label: "Grupos",           href: "/profesor/grupos",          icon: "users",          priority: 3.2 },
    { label: "Chats",            href: "/profesor/chats",        icon: "messageCircle",  priority: 3.5 },
    { label: "Ganancias",        href: "/profesor/ganancias",       icon: "wallet",         priority: 4 },
    // "Disponibilidad" oculta del menú (Gelfis 2026-10-07) — se edita
    // igual desde Calendario, que incluye el mismo editor + bloqueos.
    // "Materiales" y "Recursos" ocultos de nuevo (Gelfis 2026-10-12;
    // habían vuelto el 09-10 para Sabine). Rutas vivas por enlace
    // directo: /profesor/materiales y /profesor/recursos.
    { label: "Grabaciones",      href: "/profesor/grabaciones",     icon: "video",          priority: 6.5 },
    // Serie del Bono de Acción Rápida — los profes la conocen para
    // venderla en el cierre (Gelfis 2026-11-27). Ruta /profesor/serie:
    // /profesor/videos es el Estudio de grabación (checklist YouTube).
    { label: "Videos (para estudiantes)", href: "/profesor/serie", icon: "video",           priority: 6.7 },
    // Cursos destacado: justo debajo de "Hoy" (Gelfis 2026-10-01).
    { label: "Cursos",           href: "/profesor/cursos",          icon: "graduationCap",  priority: 1.1 },
    // Tour guiado bajo demanda (Gelfis 2026-10-24).
    { label: "¿Cómo funciona?",  href: "/profesor?ayuda=1",         icon: "star",           priority: 9 },  // vídeo o paso a paso (2026-11-05)
    // Perfil con cambio de contraseña (Gelfis 2026-10-29, caso Adrián).
    { label: "Perfil",           href: "/profesor/perfil",          icon: "userCircle",     priority: 8 },
  ],
  // OJO: el sidebar de ESCRITORIO pinta en el orden de este array; la
  // `priority` solo ordena la barra inferior móvil. Mantener ambos en
  // sintonía (lección 2026-10-30: reordenar solo priority no bastó).
  student: [
    { label: "Hoy",          href: "/estudiante",               icon: "home",           priority: 1 },
    { label: "Mis clases",   href: "/estudiante/clases",        icon: "calendarDays",   priority: 2 },
    // Cursos en 3ª posición, tras Hoy y Mis clases (Gelfis 2026-10-30).
    { label: "Cursos",       href: "/estudiante/cursos",        icon: "graduationCap",  priority: 2.1 },
    { label: "Apuntes",     href: "/estudiante/apuntes",       icon: "fileText",       priority: 2.3 },
    { label: "Chats",       href: "/estudiante/chats",      icon: "messageCircle",  priority: 2.5 },
    // "Material" oculto del menú (Gelfis 2026-10-01) — ruta viva; el
    // contenido canónico son los Cursos (SCHULE).
    // "Grabaciones" oculto del menú (Gelfis 2026-10-24, segunda vez —
    // ya lo pidió el 2026-10-20 y otra sesión lo restauró el 22; si se
    // vuelve a pedir que sea visible, confirmar con Gelfis primero).
    // La ruta /estudiante/grabaciones sigue viva por enlace directo.
    { label: "Certificados", href: "/estudiante/certificados",  icon: "award",          priority: 6 },
    // Serie "Un dominicano en Alemania" (Gelfis 2026-10-28). Abajo,
    // justo encima de "Perfil" (Gelfis 2026-10-30).
    { label: "Videos",      href: "/estudiante/videos",        icon: "video",          priority: 7.5 },
    // Perfil con cambio de contraseña (Gelfis 2026-10-29, caso Adrián).
    { label: "Perfil",       href: "/estudiante/perfil",        icon: "userCircle",     priority: 8 },
    // Tour guiado bajo demanda (Gelfis 2026-10-24).
    { label: "¿Cómo funciona?", href: "/estudiante?ayuda=1",    icon: "star",           priority: 9 },  // vídeo o paso a paso (2026-11-05)
  ],
  closer: closerItems(),
  setter: setterItems(),
};

function adminItems(): NavItem[] {
  return [
    { label: "Hoy",                href: "/admin",                icon: "home",          priority: 1 },
    // Gelfis hace de closer desde su propia cuenta (2026-12-12): cola de
    // cierre del closer alias (lib/closer-alias.ts).
    { label: "Hoy (cierre)",       href: "/closer/hoy",           icon: "clock",         priority: 1.4 },
    { label: "Mis Leads (cierre)", href: "/closer/urgentes",      icon: "users",         priority: 1.5 },
    { label: "Clases",             href: "/admin/clases",         icon: "calendarDays",  priority: 2 },
    { label: "Clases de prueba",   href: "/admin/clasedeprueba",  icon: "userCheck",     priority: 2.3 },
    { label: "Club del sábado",    href: "/admin/club",           icon: "users",         priority: 2.35 },
    { label: "Mi disponibilidad",  href: "/admin/disponibilidad", icon: "clock",         priority: 2.4 },
    { label: "Grabaciones",      href: "/admin/grabaciones",    icon: "video",         priority: 2.5 },
    { label: "Videos",           href: "/admin/videos",         icon: "video",         priority: 2.55 },
    // Chat de plataforma del admin (Gelfis 2026-10-09) — sus directos
    // con profes/estudiantes. No confundir con "Mensajes"
    // (/admin/mensajes = estadísticas de plantillas).
    { label: "Chats",       href: "/admin/chats",       icon: "messageCircle", priority: 2.7 },
    { label: "Estudiantes", href: "/admin/estudiantes", icon: "graduationCap", priority: 3 },
    { label: "Empresa",    href: "/admin/empresa",     icon: "trendingUp",    priority: 3.5 },
    { label: "Finanzas",    href: "/admin/finanzas",    icon: "wallet",        priority: 4 },
    { label: "Horas",       href: "/admin/horas",       icon: "clock",         priority: 4.5 },
    // "Funnel" unifica los antiguos /admin/leads + /admin/ads en una
    // sola página (KPIs + lista de leads + atribución por landing). Las
    // rutas viejas siguen redirigiendo aquí, pero el menú apunta directo.
    { label: "Funnel",      href: "/admin/funnel",      icon: "users",         priority: 6 },
    { label: "Profesores",  href: "/admin/profesores",  icon: "userCheck",     priority: 7 },
    { label: "Reseñas",     href: "/admin/resenas",     icon: "star",          priority: 8.5 },
    { label: "Referidos",   href: "/admin/referidos",   icon: "heart",         priority: 8.7 },
    { label: "Comunicados", href: "/admin/comunicados", icon: "messageCircle", priority: 9 },
    { label: "Asistente IA", href: "/admin/asistente",  icon: "messageCircle", priority: 9.2 },
    { label: "Closers",     href: "/admin/closers",     icon: "userCheck",     priority: 9.5 },
    // Restaurado 2026-10-26: el primer setter empieza a trabajar y
    // Gelfis necesita gestionarlos desde el menú (alta + métricas).
    { label: "Setters",     href: "/admin/setters",     icon: "userCheck",     priority: 9.52 },
    // Ocultos del menú (Gelfis 2026-10-07, simplificación de la vista
    // admin) — las rutas siguen vivas por enlace directo: Sesiones Plan
    // (/admin/sesiones), Grupos (/admin/grupos), Semáforo
    // (/admin/semaforo), Reportes (/admin/reportes), Reactivación
    // (/admin/reactivacion), Aprobaciones (/admin/aprobaciones) y
    // Config CRM (/admin/config/cadencia).
  ];
}

function closerItems(): NavItem[] {
  // Menú simplificado (Gelfis 2026-11-27): Urgentes, Mis números, Chats,
  // Grabaciones y Perfil — TODO el trabajo vive en Urgentes (cola +
  // buscador + En seguimiento). Fuera del menú pero con rutas vivas por
  // enlace directo: "Mis leads" (/closer/leads, cola /sesion-plan por
  // semáforo), "Sesiones", "Calendario" y "Mi disponibilidad" — las usan
  // los closers con acepta_sesiones.
  return [
    // CRM Closer F2 (Gelfis 2026-11-25): cola de cierre post-trial /
    // no-shows / antiguos. Primera en el array = primera en el sidebar.
    // Renombrada "Urgentes" → "Mis Leads" (Gelfis 2026-11-27); la ruta
    // sigue siendo /closer/urgentes (la antigua /closer/leads vive fuera
    // del menú para sesion-plan).
    { label: "Mis Leads",          href: "/closer/urgentes",       icon: "users",      priority: 0.5 },
    { label: "Mis numeros",        href: "/closer/numeros",        icon: "trendingUp", priority: 3 },
    // Chat con la academia y el equipo de ventas (Gelfis 2026-11-27).
    { label: "Chats",              href: "/closer/chats",          icon: "messageCircle", priority: 3.2 },
    { label: "Grabaciones",         href: "/closer/grabaciones",    icon: "video",      priority: 3.5 },
    { label: "Perfil",             href: "/closer/perfil",         icon: "userCircle", priority: 4 },
  ];
}

function setterItems(): NavItem[] {
  return [
    // "Mi cola" consolidada aquí (Gelfis 2026-11-24): calientes, hoy,
    // mañana y no-shows en una sola página; /setter redirige a esta.
    { label: "Leads Urgentes", href: "/setter/urgentes", icon: "users",  priority: 1 },
    // Leads ya contactados, con buscador y estados — incluye "💬
    // Respondió" para los que contestan después de un "no contestó"
    // (Gelfis 2026-10-27).
    { label: "Atendidos", href: "/setter/atendidos", icon: "userCheck",  priority: 1.5 },
    // Buscador global: TODOS los leads, teléfono por subcadena
    // (Gelfis 2026-11-10).
    { label: "Buscar",    href: "/setter/buscar",    icon: "barChart3",  priority: 1.7 },
    // Chat con la academia y el equipo de ventas (Gelfis 2026-11-27).
    { label: "Chats",     href: "/setter/chats",     icon: "messageCircle", priority: 1.8 },
    { label: "Perfil",    href: "/setter/perfil",    icon: "userCircle", priority: 2 },
  ];
}

/** The first 4 items (lowest priority numbers) go in the mobile bottom bar. */
export function bottomNavItems(items: NavItem[]): NavItem[] {
  return [...items].sort((a, b) => a.priority - b.priority).slice(0, 4);
}

/** Everything beyond the first 4 goes into the "Más" drawer. */
export function drawerExtras(items: NavItem[]): NavItem[] {
  return [...items].sort((a, b) => a.priority - b.priority).slice(4);
}
