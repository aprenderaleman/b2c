-- 186 · Popup de Año Nuevo 2027 también para profes (Gelfis 2026-12-31)
--
-- Solo agradecimiento + deseos para 2027 (sin reseña). Interruptor propio:
-- system_config.ny2027_popup_teachers = 'on' | 'off'.
-- "Visto" en teachers.onboarding.ny2027_popup.

INSERT INTO system_config (key, value)
VALUES ('ny2027_popup_teachers', 'off')
ON CONFLICT (key) DO NOTHING;
