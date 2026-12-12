-- 173 · Club de conversación: primer sábado (Gelfis, 2026-12-09).
-- Antes de esta fecha no se crean sesiones (ver ensureUpcomingSesiones).
INSERT INTO system_config (key, value) VALUES ('club_inicio', '2027-01-02')
ON CONFLICT (key) DO NOTHING;
