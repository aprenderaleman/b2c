-- 185 · Reseñas de fin de año (Gelfis 2026-12-31)
--
-- Popup único de Año Nuevo 2027 para estudiantes: agradecimiento +
-- botón para dejar una reseña (texto, estrellas y/o audio) sobre su
-- experiencia con Aprender-Aleman.de y su profe. El audio vive en R2
-- (student-reviews/<campaign>/<uuid>.<ext>); aquí solo la clave.
--
-- Visibilidad del popup: system_config.ny2027_popup = 'on' | 'off'.
-- "Visto" se guarda en students.onboarding.ny2027_popup (timestamp).

CREATE TABLE IF NOT EXISTS student_year_reviews (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign         text NOT NULL DEFAULT 'ny2027',
  student_id       uuid REFERENCES students(id) ON DELETE SET NULL,
  user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
  teacher_id       uuid REFERENCES teachers(id) ON DELETE SET NULL,
  rating_academy   smallint CHECK (rating_academy BETWEEN 1 AND 5),
  rating_teacher   smallint CHECK (rating_teacher BETWEEN 1 AND 5),
  comment          text,
  audio_url        text,
  audio_mime       text,
  audio_seconds    integer,
  consent_publish  boolean NOT NULL DEFAULT false,
  is_test          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_year_reviews_campaign_idx
  ON student_year_reviews (campaign, created_at DESC);

-- Una reseña real por estudiante y campaña (las de prueba no cuentan).
CREATE UNIQUE INDEX IF NOT EXISTS student_year_reviews_one_per_student
  ON student_year_reviews (campaign, student_id)
  WHERE student_id IS NOT NULL AND NOT is_test;

ALTER TABLE student_year_reviews ENABLE ROW LEVEL SECURITY;

INSERT INTO system_config (key, value)
VALUES ('ny2027_popup', 'off')
ON CONFLICT (key) DO NOTHING;
