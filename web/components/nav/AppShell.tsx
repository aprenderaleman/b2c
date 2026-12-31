"use client";

import { useState } from "react";
import { NotificationsBell } from "@/components/NotificationsBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Logo } from "@/components/Logo";
import { NewYearBadge, NewYearBanner, NewYearFireworks } from "@/components/seasonal/NewYear2027";
import { NewYearThanksLoader } from "@/components/seasonal/NewYearThanksModal";
import { SidebarDesktop } from "./SidebarDesktop";
import { BottomNavMobile } from "./BottomNavMobile";
import { ImpersonatePicker } from "./ImpersonatePicker";
import { SystemHealthDot } from "@/components/admin/SystemHealthDot";
import { LmsHealthDot } from "@/components/admin/LmsHealthDot";
import { ReferralWidget } from "@/components/referrals/ReferralWidget";
import { bottomNavItems, drawerExtras, type NavItem } from "@/lib/nav-items";
import { useChatUnread, CHAT_HREFS } from "./useChatUnread";
import type { Role } from "@/lib/rbac";

/**
 * Role-aware app shell. Renders:
 *   - Desktop (≥lg): sidebar + top header + main content
 *   - Mobile  (<lg): compact header + content + fixed bottom tab bar
 *
 * The server component layout passes `items`, `role`, `userDisplayName`,
 * `impersonated` and the server-action `logoutAction`; everything
 * interactive happens here.
 */
export function AppShell({
  items,
  role,
  userDisplayName,
  impersonated,
  logoutForm,
  children,
}: {
  items:           NavItem[];
  role:            Role;
  userDisplayName: string;
  impersonated:    boolean;
  logoutForm:      React.ReactNode;     // a <form action={serverAction}> with a submit button
  children:        React.ReactNode;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const primary = bottomNavItems(items);
  const extras  = drawerExtras(items);
  // Resaltado amarillo del ítem Mensajes/Chats cuando hay no leídos
  // (Gelfis 2026-10-10). Solo se consulta si este rol tiene ítem de chat.
  const hasChatItem = items.some(it => CHAT_HREFS.has(it.href));
  const chatUnread  = useChatUnread(hasChatItem);

  // Modo MIXTO (Gelfis 2026-12-09, sustituye al claro): menú azul
  // marino + lienzo crema, como las lecciones de SCHULE. El envoltorio
  // `dark contents mix-nav` activa las variantes dark: del menú también
  // cuando la página está en modo mixto; colores finos en globals.css.
  return (
    <div className="app-canvas min-h-screen bg-[#FAF4EA] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <div className="dark contents mix-nav">
        <SidebarDesktop
          items={items}
          role={role}
          impersonated={impersonated}
          onOpenImpersonate={() => setPickerOpen(true)}
          chatUnread={chatUnread}
        />
      </div>

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top header — minimal on desktop, compact on mobile */}
        <header className="sticky top-0 z-30 h-14 border-b border-[#E6DAC5] dark:border-slate-800 bg-[#FAF4EA]/90 dark:bg-slate-900/90 backdrop-blur flex items-center px-4 sm:px-6 gap-2">
          <div className="lg:hidden">
            <Logo variant="compact" href={defaultHome(role)} size={32} />
          </div>
          <div className="flex-1" />
          <NewYearBadge />
          {role === "student" && <ReferralWidget />}
          {(role === "admin" || role === "superadmin") && (
            <>
              <SystemHealthDot />
              <LmsHealthDot />
            </>
          )}
          <NotificationsBell />
          <ThemeToggle />
          <span
            className="hidden lg:inline-block [&_button]:text-xs [&_button]:font-medium [&_button]:text-slate-600 dark:[&_button]:text-slate-300 [&_button]:hover:text-brand-600 dark:[&_button]:hover:text-brand-400"
            title={userDisplayName}
          >
            {logoutForm}
          </span>
        </header>

        <main className="flex-1 pb-[calc(env(safe-area-inset-bottom)+4.5rem)] lg:pb-6">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-4 sm:py-6">
            <NewYearBanner role={role} />
            {children}
          </div>
        </main>
      </div>

      <div className="dark contents mix-nav">
        <BottomNavMobile
          primary={primary}
          extras={extras}
          logoutForm={logoutForm}
          chatUnread={chatUnread}
        />
      </div>

      <ImpersonatePicker open={pickerOpen} onClose={() => setPickerOpen(false)} />
      <NewYearFireworks />
      {(role === "student" || role === "teacher") && !impersonated && <NewYearThanksLoader />}
    </div>
  );
}

function defaultHome(role: Role): string {
  if (role === "teacher") return "/profesor";
  if (role === "student") return "/estudiante";
  if (role === "closer")  return "/closer";
  if (role === "setter")  return "/setter";
  return "/admin";
}
