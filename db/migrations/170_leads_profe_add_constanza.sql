-- Migration 170: leads.profe acepta 'constanza' (landing /clase-profe?profe=constanza,
-- campaña Meta Reels CH, Gelfis 2026-12-05).
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_profe_check;

ALTER TABLE leads
  ADD CONSTRAINT leads_profe_check
  CHECK (profe IS NULL OR profe IN ('sabine', 'jonathan', 'thomas', 'simon', 'aracely', 'veronica', 'sina', 'constanza', 'generico'));
