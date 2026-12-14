-- Migration 178: leads.profe acepta 'myriam' (landing /clase-profe?profe=myriam,
-- campaña Meta Reels DACH, Gelfis 2026-12-14).
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_profe_check;

ALTER TABLE leads
  ADD CONSTRAINT leads_profe_check
  CHECK (profe IS NULL OR profe IN ('sabine', 'jonathan', 'thomas', 'simon', 'aracely', 'veronica', 'sina', 'constanza', 'myriam', 'generico'));
