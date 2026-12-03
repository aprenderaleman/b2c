-- 169: seguimiento "asistio_inicial" (Gelfis 2026-12-03).
-- El primer mensaje de "Asistió" (WhatsApp + email) sale 15 min después
-- de marcar la asistencia en vez de al instante. Si en ese tiempo el
-- profe envía la oferta, schedulePostTrialFollowup cancela este pendiente
-- y el lead recibe un solo mensaje (el del enlace de inscripción).
ALTER TABLE post_trial_followups DROP CONSTRAINT IF EXISTS post_trial_followups_kind_check;
ALTER TABLE post_trial_followups ADD CONSTRAINT post_trial_followups_kind_check
  CHECK (kind = ANY (ARRAY['asistio'::text, 'no_asistio'::text, 'reagendar'::text, 'enviar_enlace'::text, 'asistio_inicial'::text]));
