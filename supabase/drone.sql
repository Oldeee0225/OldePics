-- =====================================================================
--  OldePics — sección Drone
--  Cada álbum pertenece a una sección: 'collection' (Collections) o
--  'drone' (Drone). Misma tabla, misma lógica (contraseña, fotos…).
--  Ejecutar una vez en Supabase → SQL Editor (se puede repetir sin problema).
-- =====================================================================

alter table public.albums
  add column if not exists kind text not null default 'collection';

alter table public.albums drop constraint if exists albums_kind_check;
alter table public.albums
  add constraint albums_kind_check check (kind in ('collection', 'drone'));

create index if not exists albums_kind_idx on public.albums (kind, is_published);
