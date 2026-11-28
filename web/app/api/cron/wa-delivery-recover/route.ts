import { NextResponse } from "next/server";

/**
 * DESACTIVADO 2026-11-28 (post-caso Saurelis).
 *
 * El diseño original hacía `deleteSession` + resend. El diag con la
 * instancia V6 reveló que:
 *   - Evolution NO expone /chat/deleteSession (404 en 4 shapes).
 *   - Evolution findMessages NO devuelve el campo `status` → el
 *     monitor nunca podía decidir qué estaba stuck.
 *
 * El cron creaba filas nuevas al reenviar (sin skipTracking), que
 * también se marcaban stuck, produciendo loop con 9+ reenvíos a un
 * mismo lead en 1h.
 *
 * Reconstrucción pendiente con enfoque webhook-driven: suscribirse
 * a MESSAGES_UPDATE y usar el ack real como source of truth.
 */

export const runtime  = "nodejs";
export const dynamic  = "force-dynamic";

export async function GET()  { return NextResponse.json({ ok: true, disabled: true, since: "2026-11-28" }); }
export async function POST() { return NextResponse.json({ ok: true, disabled: true, since: "2026-11-28" }); }
