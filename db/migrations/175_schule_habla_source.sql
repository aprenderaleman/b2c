-- 175: alumnos creados automáticamente por SCHULE al contratar el plan
-- Habla (Club de conversación). POST /api/internal/club/member los da
-- de alta con conversion_source = 'schule_habla' y 0 clases; al darse de
-- baja de Habla solo se desactivan los que tienen esta marca y ningún
-- curso propio.
alter table students drop constraint if exists students_conversion_source_check;
alter table students add constraint students_conversion_source_check
  check (conversion_source = any (array['stripe_auto'::text, 'manual'::text, 'legacy'::text, 'schule_habla'::text]));
