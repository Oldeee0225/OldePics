-- =====================================================================
--  OldePics — ver la contraseña de los álbumes en el panel de admin
--  Además del hash (con el que se comprueba la contraseña), se guarda una
--  copia legible que SOLO puede leer el usuario admin (sesión iniciada).
--  Los visitantes no pueden leer esta tabla de ninguna forma.
--  Las contraseñas puestas antes de esto no se pueden recuperar (solo
--  existía el hash): vuelve a ponerlas en Edit para que se vean.
--  Ejecutar una vez en Supabase → SQL Editor (se puede repetir sin problema).
-- =====================================================================

alter table public.album_secrets add column if not exists password_plain text;

-- Poner / cambiar / quitar la contraseña: ahora guarda también la copia legible
create or replace function public.set_album_password(p_album_id uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if auth.role() <> 'authenticated' then
    raise exception 'not allowed';
  end if;
  if p_password is null or length(trim(p_password)) = 0 then
    delete from album_secrets where album_id = p_album_id;
    update albums set is_protected = false where id = p_album_id;
  else
    insert into album_secrets (album_id, password_hash, password_plain)
    values (p_album_id, crypt(p_password, gen_salt('bf', 10)), p_password)
    on conflict (album_id) do update
      set password_hash = excluded.password_hash,
          password_plain = excluded.password_plain;
    update albums set is_protected = true where id = p_album_id;
  end if;
end $$;

revoke execute on function public.set_album_password(uuid, text) from public, anon;
grant execute on function public.set_album_password(uuid, text) to authenticated;

-- Lectura: solo el admin, y solo estas dos columnas (nunca el hash)
revoke all on public.album_secrets from anon;
grant select (album_id, password_plain) on public.album_secrets to authenticated;

drop policy if exists "admin read album passwords" on public.album_secrets;
create policy "admin read album passwords" on public.album_secrets
  for select to authenticated using (true);
