-- Vitrine comercial da TV LaCorte: arquivos no Storage e metadados no banco.
create table if not exists public.lacorte_tv_media (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  storage_path text not null unique,
  media_type text not null check (media_type in ('image','video')),
  duration_seconds integer not null default 8 check (duration_seconds between 4 and 60),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.lacorte_tv_media enable row level security;
revoke all on table public.lacorte_tv_media from public, anon, authenticated;
grant select on table public.lacorte_tv_media to anon, authenticated;
grant insert (title,storage_path,media_type,duration_seconds,sort_order,active) on public.lacorte_tv_media to authenticated;
grant update (title,storage_path,media_type,duration_seconds,sort_order,active) on public.lacorte_tv_media to authenticated;
grant delete on public.lacorte_tv_media to authenticated;
create policy lacorte_tv_media_public_active_read on public.lacorte_tv_media for select to anon,authenticated using (active or private.is_lacorte_admin());
create policy lacorte_tv_media_admin_insert on public.lacorte_tv_media for insert to authenticated with check (private.is_lacorte_admin());
create policy lacorte_tv_media_admin_update on public.lacorte_tv_media for update to authenticated using (private.is_lacorte_admin()) with check (private.is_lacorte_admin());
create policy lacorte_tv_media_admin_delete on public.lacorte_tv_media for delete to authenticated using (private.is_lacorte_admin());
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('lacorte-tv-media','lacorte-tv-media',true,209715200,
 array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm'])
on conflict (id) do update set public=true,file_size_limit=209715200,allowed_mime_types=excluded.allowed_mime_types;
create policy lacorte_tv_media_storage_admin_insert on storage.objects for insert to authenticated with check (bucket_id='lacorte-tv-media' and private.is_lacorte_admin());
create policy lacorte_tv_media_storage_admin_delete on storage.objects for delete to authenticated using (bucket_id='lacorte-tv-media' and private.is_lacorte_admin());