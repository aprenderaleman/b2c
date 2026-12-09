-- 174 · Club de conversación: historial de turnos soltados (Gelfis, 2026-12-09).
-- Cuando un profe suelta un sábado que había tomado tiene que explicar por
-- qué; el motivo queda guardado y se muestra en su ficha de /admin/profesores.
CREATE TABLE IF NOT EXISTS club_liberaciones (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id    uuid NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  sesion_id     uuid REFERENCES club_sesiones(id) ON DELETE SET NULL,
  scheduled_at  timestamptz NOT NULL,
  motivo        text NOT NULL,
  inscritos     integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS club_liberaciones_teacher_idx ON club_liberaciones (teacher_id, created_at DESC);
ALTER TABLE club_liberaciones ENABLE ROW LEVEL SECURITY;
