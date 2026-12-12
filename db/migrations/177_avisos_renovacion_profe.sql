-- 177 · Aviso persistente al profe cuando a su estudiante le quedan 10 (y 5)
-- clases o menos (Gelfis, 2026-12-12). El profe lo ve en toda la plataforma
-- hasta que confirma con un clic que habló con el estudiante de sus próximos
-- pasos y le mostró los planes actuales. La campana sola no bastaba.
CREATE TABLE IF NOT EXISTS avisos_renovacion_profe (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id       uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  hito             integer NOT NULL,
  restantes        integer NOT NULL,
  total            integer NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  confirmed_at     timestamptz,
  UNIQUE (student_id, hito)
);
CREATE INDEX IF NOT EXISTS avisos_renovacion_profe_pendientes_idx
  ON avisos_renovacion_profe (teacher_user_id) WHERE confirmed_at IS NULL;
ALTER TABLE avisos_renovacion_profe ENABLE ROW LEVEL SECURITY;
