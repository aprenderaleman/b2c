import { supabaseAdmin } from "./supabase";

/** Pago fijo al profe por clase del Club (céntimos). Gelfis 2026-12-09: 20 € a todos. */
export const CLUB_PAY_CENTS_DEFAULT = 2000;

/** Lee system_config.club_pago_cents (lo mismo que usa el trigger de la migration 172). */
export async function getClubPayCents(): Promise<number> {
  try {
    const { data } = await supabaseAdmin().from("system_config").select("value").eq("key", "club_pago_cents").maybeSingle();
    const n = Number((data as { value?: string } | null)?.value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : CLUB_PAY_CENTS_DEFAULT;
  } catch {
    return CLUB_PAY_CENTS_DEFAULT;
  }
}
