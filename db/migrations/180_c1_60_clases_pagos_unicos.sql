-- Migration 180: C1 = 60 clases (antes 48) y pagos únicos alineados con la
-- web (Gelfis 2026-12-16). Regla: 12 % menos que el Estándar mensual.
--   C1:            60 clases · 8 × 390 = 3.120 → 2.750 €
--   Fluidez Total: 92 clases · 12 × 390 = 4.680 → 4.120 €
-- Solo catálogo v2; alumnos y ofertas existentes conservan lo suyo.
UPDATE catalog_plans SET price_cents = 275000, classes_total = 60,
       stripe_link = 'https://buy.stripe.com/14AeV69Ln2vi5JR2uP0co1p'
 WHERE version_id = '22222222-0000-0000-0000-000000000002' AND slug = 'c1';
UPDATE catalog_plans SET price_cents = 412000, classes_total = 92,
       stripe_link = 'https://buy.stripe.com/aFaaEQ3mZ7PC2xF5H10co1q'
 WHERE version_id = '22222222-0000-0000-0000-000000000002' AND slug = 'fluidez_total';
