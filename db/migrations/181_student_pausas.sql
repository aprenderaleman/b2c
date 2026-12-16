-- Migration 181: registro de pausas de los estudiantes (Gelfis 2026-12-16).
-- Condiciones v2.2, §6.2 bis: una pausa de un mes (30 días) o más pone fin a
-- la Garantía de Nivel (inscritos desde 2026-12-17). El trigger registra la
-- pausa venga de donde venga (panel, API o SQL), desde hoy en adelante.
CREATE TABLE IF NOT EXISTS student_pausas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  started_on   date NOT NULL,
  ended_on     date,
  -- Interrupción causada por la academia o el profe: no cuenta como pausa.
  por_academia boolean NOT NULL DEFAULT false,
  origen       text NOT NULL DEFAULT 'auto',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_on IS NULL OR ended_on >= started_on)
);
CREATE INDEX IF NOT EXISTS student_pausas_student_idx ON student_pausas (student_id, started_on DESC);
CREATE UNIQUE INDEX IF NOT EXISTS student_pausas_abierta_idx ON student_pausas (student_id) WHERE ended_on IS NULL;
ALTER TABLE student_pausas ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION tg_students_registrar_pausa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  hoy date := (now() AT TIME ZONE 'Europe/Berlin')::date;
BEGIN
  IF NEW.subscription_status::text = 'paused' AND OLD.subscription_status::text <> 'paused' THEN
    -- Reactivado y pausado el mismo día (corrección): sigue la misma pausa.
    UPDATE student_pausas SET ended_on = NULL, updated_at = now()
     WHERE id = (SELECT id FROM student_pausas WHERE student_id = NEW.id AND ended_on = hoy
                  ORDER BY created_at DESC LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM student_pausas WHERE student_id = NEW.id AND ended_on IS NULL);
    INSERT INTO student_pausas (student_id, started_on)
    SELECT NEW.id, hoy
     WHERE NOT EXISTS (SELECT 1 FROM student_pausas WHERE student_id = NEW.id AND ended_on IS NULL);
  ELSIF OLD.subscription_status::text = 'paused' AND NEW.subscription_status::text <> 'paused' THEN
    UPDATE student_pausas SET ended_on = GREATEST(hoy, started_on), updated_at = now()
     WHERE student_id = NEW.id AND ended_on IS NULL;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS students_registrar_pausa ON students;
CREATE TRIGGER students_registrar_pausa
  AFTER UPDATE OF subscription_status ON students
  FOR EACH ROW EXECUTE FUNCTION tg_students_registrar_pausa();
