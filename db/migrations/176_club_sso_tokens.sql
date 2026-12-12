-- 176: acceso directo al aula del Club desde SCHULE (2026-12-12).
-- POST /api/internal/club/sso-link crea un token de un solo uso (se guarda
-- solo su hash SHA-256) que caduca a los 90 s; el proveedor "club-sso"
-- de NextAuth lo consume y abre sesión del alumno. Solo alumnos creados
-- por SCHULE (conversion_source = 'schule_habla'), nunca de la academia.
create table if not exists club_sso_tokens (
  token_hash  text primary key,
  user_id     uuid not null references users(id) on delete cascade,
  sesion_id   uuid not null references club_sesiones(id) on delete cascade,
  class_id    uuid not null references classes(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists club_sso_tokens_expires_idx on club_sso_tokens (expires_at);
