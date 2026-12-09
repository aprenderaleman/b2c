-- 171_club_sabado.sql — Gelfis 2026-12-09
--
-- Club de conversación de los sábados: una clase grupal semanal abierta
-- a TODOS los alumnos activos. Asistir es opcional; el alumno confirma
-- con un botón ("Me apunto").
--
-- Decisiones de Gelfis:
--   - Saldo APARTE: no descuenta de las clases individuales del alumno
--     (class_participants.counts_as_session = false) y no cuenta para la
--     Garantía de Nivel.
--   - Cupo ilimitado; aviso al admin al pasar de 10 apuntados.
--   - El profe se decide después: por eso la sesión vive en su propia
--     tabla y la fila de `classes` (que exige profe en todo el código)
--     solo se crea al asignar profe.
--
-- classes.is_club marca la clase real para excluirla del saldo
-- "disponibles" (lib/class-balance.ts) y de la garantía
-- (lib/garantia-nivel.ts).

ALTER TABLE classes ADD COLUMN IF NOT EXISTS is_club boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS classes_is_club_idx ON classes (scheduled_at) WHERE is_club;

CREATE TABLE IF NOT EXISTS club_sesiones (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  scheduled_at      timestamptz NOT NULL UNIQUE,
  duration_minutes  integer     NOT NULL DEFAULT 50 CHECK (duration_minutes BETWEEN 15 AND 240),
  teacher_id        uuid        REFERENCES teachers(id) ON DELETE SET NULL,
  class_id          uuid        REFERENCES classes(id)  ON DELETE SET NULL,
  status            text        NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta', 'cancelada')),
  -- Guards de avisos (un solo envío por sesión).
  recordatorio_at   timestamptz,
  aviso_cupo_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS club_inscripciones (
  sesion_id   uuid        NOT NULL REFERENCES club_sesiones(id) ON DELETE CASCADE,
  student_id  uuid        NOT NULL REFERENCES students(id)      ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sesion_id, student_id)
);

CREATE INDEX IF NOT EXISTS club_inscripciones_student_idx ON club_inscripciones (student_id);

-- Interruptor de la función. 'off' = nada visible para alumnos ni cron.
INSERT INTO system_config (key, value)
VALUES ('club_sabado', 'off')
ON CONFLICT (key) DO NOTHING;

-- Solo el service role (supabaseAdmin) toca estas tablas.
ALTER TABLE club_sesiones      ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_inscripciones ENABLE ROW LEVEL SECURITY;
