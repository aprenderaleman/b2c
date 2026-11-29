import { notFound } from "next/navigation";
import { requireRole } from "@/lib/rbac";
import { TRIAL_DECKS, DECK_LEVELS, type DeckLevel } from "@/lib/trial-decks";
import { SlideDeck } from "@/components/presentacion/SlideDeck";

export const dynamic = "force-dynamic";

/**
 * /presentacion/[nivel] — presentación de la clase de prueba (a0…c1).
 * Reemplaza los decks de Gamma (Gelfis 2026-11-29). Ruta de nivel
 * superior a propósito: sin barra lateral del panel, para compartir
 * pantalla limpia en el aula. Solo profes y admins.
 */
export async function generateMetadata({ params }: { params: Promise<{ nivel: string }> }) {
  const { nivel } = await params;
  const deck = TRIAL_DECKS[nivel.toLowerCase() as DeckLevel];
  return { title: deck ? `${deck.label} · ${deck.title}` : "Presentación" };
}

export default async function PresentacionPage({ params }: { params: Promise<{ nivel: string }> }) {
  await requireRole(["teacher", "admin", "superadmin"]);
  const { nivel } = await params;
  const lvl = nivel.toLowerCase() as DeckLevel;
  if (!DECK_LEVELS.includes(lvl)) notFound();
  return <SlideDeck deck={TRIAL_DECKS[lvl]} />;
}
