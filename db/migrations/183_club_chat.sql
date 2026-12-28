-- 183: chat de grupo por sábado del Club de conversación (Gelfis 2026-12-28).
-- Un chat por club_sesiones: profe del turno + alumnos apuntados + la
-- cuenta de la academia (Stiv). Lo mantiene lib/club-chat.ts.
alter table public.chats
  add column if not exists club_sesion_id uuid
    references public.club_sesiones(id) on delete set null;

create unique index if not exists chats_club_sesion_id_key
  on public.chats(club_sesion_id) where club_sesion_id is not null;
