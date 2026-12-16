-- Migration 179: ritmo Starter (Gelfis 2026-12-16): 4 clases/mes, 195 €/mes.
-- Mismas condiciones que el resto de ritmos. Bono de cierre 15 € (propuesto,
-- editable aquí). Solo catálogo activo v2. Idempotente.
INSERT INTO catalog_plans (version_id, slug, label, type, price_cents, classes_per_month, stripe_link, surcharge_pct, sort_order)
SELECT '22222222-0000-0000-0000-000000000002', 'starter', 'Starter', 'subscription', 19500, 4,
       'https://buy.stripe.com/8x2aEQaPr6Ly5JRd9t0co1z', 20, 0
WHERE NOT EXISTS (SELECT 1 FROM catalog_plans WHERE version_id = '22222222-0000-0000-0000-000000000002' AND slug = 'starter');

INSERT INTO catalog_bonos (version_id, plan_slug, bono_cents, e2_factor, renewal_full)
SELECT '22222222-0000-0000-0000-000000000002', 'starter', 1500, 0.5, true
WHERE NOT EXISTS (SELECT 1 FROM catalog_bonos WHERE version_id = '22222222-0000-0000-0000-000000000002' AND plan_slug = 'starter');
