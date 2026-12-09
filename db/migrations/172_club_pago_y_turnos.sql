-- 172_club_pago_y_turnos.sql — Gelfis 2026-12-09
--
-- Club de conversación de los sábados, segunda parte:
--   1. Pago fijo al profe: 20 € por clase del club, igual para todos,
--      sin depender de su tarifa grupal (system_config.club_pago_cents).
--      Una clase del club es siempre 1 unidad, dure lo que dure.
--   2. Los profes toman ellos mismos los sábados (/profesor/club); la
--      columna aviso_profes_at evita repetir el aviso "sábado sin profe".
--
-- Las dos funciones son las vigentes (migrations 144 y 136) con una
-- rama nueva para NEW.is_club; el resto del cuerpo no cambia.

INSERT INTO system_config (key, value)
VALUES ('club_pago_cents', '2000')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE club_sesiones ADD COLUMN IF NOT EXISTS aviso_profes_at timestamptz;

CREATE OR REPLACE FUNCTION public.tg_auto_bill_on_complete()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    dur int;
    units numeric;
    group_units numeric;
BEGIN
    IF NEW.status <> 'completed' THEN
        RETURN NEW;
    END IF;
    IF COALESCE(NEW.billed_hours, 0) > 0 THEN
        RETURN NEW;
    END IF;
    IF COALESCE(NEW.is_trial, FALSE) = TRUE THEN
        RETURN NEW;
    END IF;

    dur := COALESCE(NEW.actual_duration_minutes, NEW.duration_minutes);
    IF dur IS NULL OR dur < 15 THEN
        RETURN NEW;
    END IF;

    -- Club de conversación: siempre 1 unidad (pago fijo por clase).
    IF COALESCE(NEW.is_club, FALSE) = TRUE THEN
        NEW.billed_hours := 1;
        RETURN NEW;
    END IF;

    -- Grupo con unidades fijas por sesión (dúo/trío): manda el grupo.
    IF NEW.group_id IS NOT NULL THEN
        SELECT g.billing_units_per_session INTO group_units
          FROM student_groups g WHERE g.id = NEW.group_id;
        IF group_units IS NOT NULL AND group_units > 0 THEN
            NEW.billed_hours := group_units;
            RETURN NEW;
        END IF;
    END IF;

    IF dur <= 75 THEN
        units := 1;
    ELSIF dur <= 125 THEN
        units := 2;
    ELSIF dur <= 175 THEN
        units := 3;
    ELSE
        units := CEIL(dur::numeric / 50);
    END IF;

    NEW.billed_hours := units;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_classes_auto_log_hours()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
    rate_cents int;
    is_individual boolean;
    log_amount_cents int;
    log_rate numeric;
    log_currency text;
    teacher_units numeric;
BEGIN
    IF NEW.status <> 'completed' OR COALESCE(NEW.billed_hours, 0) <= 0 THEN
        RETURN NEW;
    END IF;

    IF COALESCE(NEW.is_trial, FALSE) = TRUE THEN
        SELECT t.rate_individual_cents INTO rate_cents
          FROM teachers t WHERE t.id = NEW.teacher_id;
        IF rate_cents IS NULL OR rate_cents = 0 THEN
            RETURN NEW;
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM class_hours_log WHERE class_id = NEW.id) THEN
        RETURN NEW;
    END IF;

    is_individual := (NEW.type = 'individual');
    SELECT
        CASE WHEN is_individual THEN t.rate_individual_cents ELSE t.rate_group_cents END,
        t.currency
      INTO rate_cents, log_currency
      FROM teachers t
     WHERE t.id = NEW.teacher_id;

    -- Club de conversación: pago fijo por clase, igual para todos los profes.
    IF COALESCE(NEW.is_club, FALSE) = TRUE THEN
        SELECT NULLIF(sc.value, '')::int INTO rate_cents
          FROM system_config sc WHERE sc.key = 'club_pago_cents';
        rate_cents := COALESCE(rate_cents, 2000);
    END IF;

    IF rate_cents IS NULL OR rate_cents = 0 THEN
        RETURN NEW;
    END IF;

    -- Unidades que cobra el profe: las del grupo si están definidas
    -- (dúo 90 min = 1,5), si no, las mismas que consume el alumno.
    teacher_units := NEW.billed_hours;
    IF NEW.group_id IS NOT NULL THEN
        SELECT COALESCE(sg.teacher_units_per_session, NEW.billed_hours)
          INTO teacher_units
          FROM student_groups sg WHERE sg.id = NEW.group_id;
        teacher_units := COALESCE(teacher_units, NEW.billed_hours);
    END IF;
    IF COALESCE(NEW.is_club, FALSE) = TRUE THEN
        teacher_units := 1;
    END IF;

    log_amount_cents := ROUND(teacher_units * rate_cents);
    log_rate := rate_cents / 100.0;

    INSERT INTO class_hours_log
        (class_id, teacher_id, duration_minutes, rate_at_time, amount_cents, currency, created_at)
    VALUES
        (NEW.id, NEW.teacher_id, ROUND(teacher_units * 50), log_rate, log_amount_cents,
         COALESCE(log_currency, 'EUR'), COALESCE(NEW.scheduled_at, now()))
    ON CONFLICT (class_id) DO NOTHING;

    PERFORM recompute_teacher_month(NEW.teacher_id, NEW.scheduled_at);

    RETURN NEW;
END;
$function$;
