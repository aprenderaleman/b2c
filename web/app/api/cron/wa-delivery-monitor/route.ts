import { NextResponse } from "next/server";

/**
 * DESACTIVADO 2026-11-28.
 *
 * Diag reveló que Evolution findMessages no expone el campo `status`:
 * {key, pushName, message, contextInfo, messageType, messageTimestamp,
 *  owner, source} — sin ack. Este monitor marcaba todo PENDING y luego
 * stuck de forma gratuita, disparando el recovery loop.
 *
 * Reemplazo: capturar MESSAGES_UPDATE webhook (ack real) en
 * /api/webhooks/evolution-ack y actualizar wa_delivery_tracking desde ahí.
 */

export const runtime  = "nodejs";
export const dynamic  = "force-dynamic";

export async function GET()  { return NextResponse.json({ ok: true, disabled: true, since: "2026-11-28" }); }
export async function POST() { return NextResponse.json({ ok: true, disabled: true, since: "2026-11-28" }); }
