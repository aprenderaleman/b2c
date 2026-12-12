import { supabaseAdmin } from "./supabase";
import { GUION_DEFAULT, GUION_KEY } from "./closer-guion";

/** Texto vigente del guion: el guardado por el admin o, si no hay, el original. */
export async function getGuionTexto(): Promise<{ texto: string; editado: boolean; updatedAt: string | null }> {
  try {
    const { data } = await supabaseAdmin()
      .from("system_config").select("value, updated_at").eq("key", GUION_KEY).maybeSingle();
    const row = data as { value: string; updated_at: string } | null;
    if (row && row.value.trim()) return { texto: row.value, editado: true, updatedAt: row.updated_at };
  } catch { /* cae al original */ }
  return { texto: GUION_DEFAULT, editado: false, updatedAt: null };
}
