-- =====================================================================
--  OldePics — dedicatoria de los álbumes
--  Texto opcional que aparece al principio del álbum. Solo el admin la
--  escribe. En álbumes con contraseña también queda protegida: solo se
--  entrega con la contraseña correcta (como las fotos).
--  Ejecutar una vez en Supabase → SQL Editor (se puede repetir sin problema).
-- =====================================================================

create table if not exists public.album_dedications (
  album_id   uuid primary key references public.albums(id) on delete cascade,
  title      text,
  message    text not null,
  signature  text,
  updated_at timestamptz not null default now()
);

alter table public.album_dedications enable row level security;

-- Lectura directa: admin, o álbumes publicados SIN contraseña
drop policy if exists "read dedications of public albums" on public.album_dedications;
create policy "read dedications of public albums" on public.album_dedications
  for select using (
    auth.role() = 'authenticated'
    or exists (
      select 1 from public.albums a
      where a.id = album_id and a.is_published and not a.is_protected
    )
  );

-- Escritura: solo el admin (sesión iniciada)
drop policy if exists "admin write dedications" on public.album_dedications;
create policy "admin write dedications" on public.album_dedications
  for all to authenticated using (true) with check (true);

-- Visitantes: la dedicatoria de un álbum, comprobando la contraseña si la tiene
create or replace function public.get_album_dedication(p_slug text, p_password text)
returns table (title text, message text, signature text)
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  a record;
  h text;
begin
  select id, is_published, is_protected into a from albums where slug = p_slug;
  if not found or (not a.is_published and auth.role() <> 'authenticated') then
    return;
  end if;
  if a.is_protected and auth.role() <> 'authenticated' then
    select password_hash into h from album_secrets where album_id = a.id;
    if h is null or p_password is null or crypt(p_password, h) <> h then
      raise exception 'invalid_password';
    end if;
  end if;
  return query
    select d.title, d.message, d.signature from album_dedications d where d.album_id = a.id;
end $$;

grant execute on function public.get_album_dedication(text, text) to anon, authenticated;
