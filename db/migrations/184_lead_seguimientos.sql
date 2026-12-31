-- 184: seguimientos de leads agendados por profes y admin (Gelfis 2026-12-31).
-- Botón "Agendar seguimiento" en Clases de prueba → Ver Lead. Aparecen en
-- el calendario, la plataforma los recuerda y se cierran con un resultado.
-- Lo mantiene lib/seguimientos.ts. No envía nada al lead.
create table if not exists public.lead_seguimientos (
  id                   uuid primary key default gen_random_uuid(),
  lead_id              uuid not null references public.leads(id) on delete cascade,
  user_id              uuid not null references public.users(id) on delete cascade,
  teacher_id           uuid references public.teachers(id) on delete set null,
  scheduled_at         timestamptz not null,
  note                 text,
  status               text not null default 'pendiente'
                         check (status in ('pendiente', 'hecho', 'cancelado')),
  resultado            text check (resultado in ('inscrito', 'pensando', 'no_interesado', 'no_contesto')),
  resultado_nota       text,
  done_at              timestamptz,
  reminded_at          timestamptz,
  overdue_notified_at  timestamptz,
  gcal_event_id        text,
  gcal_kind            text check (gcal_kind in ('teacher', 'admin')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists lead_seguimientos_user_pending_idx
  on public.lead_seguimientos(user_id, scheduled_at) where status = 'pendiente';
create index if not exists lead_seguimientos_lead_idx
  on public.lead_seguimientos(lead_id);
create index if not exists lead_seguimientos_teacher_time_idx
  on public.lead_seguimientos(teacher_id, scheduled_at) where status = 'pendiente';

alter table public.lead_seguimientos enable row level security;

-- notifications.type es un enum: avisos de seguimiento (campana).
alter type notification_type add value if not exists 'lead_followup_reminder';
alter type notification_type add value if not exists 'lead_followup_overdue';
alter type notification_type add value if not exists 'lead_followup_morning';
