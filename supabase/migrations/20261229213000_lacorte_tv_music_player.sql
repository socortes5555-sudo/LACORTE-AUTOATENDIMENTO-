create table if not exists public.lacorte_tv_music (
 id uuid primary key default gen_random_uuid(),
 title text not null,
 storage_path text not null unique,
 duration_seconds integer,
 sort_order integer not null default 0,
 active boolean not null default true,
 created_at timestamptz not null default now()
);
alter table public.lacorte_tv_music enable row level security;
create policy "tv music public active read" on public.lacorte_tv_music for select to anon using (active = true);
create policy "tv music admin all" on public.lacorte_tv_music for all to authenticated using (private.is_lacorte_admin()) with check (private.is_lacorte_admin());
grant select on public.lacorte_tv_music to anon, authenticated;
grant insert, update, delete on public.lacorte_tv_music to authenticated;

create table if not exists public.lacorte_tv_music_control (
 id integer primary key check (id = 1),
 command text not null default 'pause' check (command in ('play','pause','next','previous','select','volume')),
 track_id uuid null references public.lacorte_tv_music(id) on delete set null,
 volume numeric(3,2) not null default 0.65 check (volume >= 0 and volume <= 1),
 updated_at timestamptz not null default now()
);
insert into public.lacorte_tv_music_control(id,command,volume) values(1,'pause',0.65) on conflict(id) do nothing;
alter table public.lacorte_tv_music_control enable row level security;
create policy "tv music control public read" on public.lacorte_tv_music_control for select to anon using (true);
create policy "tv music control admin update" on public.lacorte_tv_music_control for all to authenticated using (private.is_lacorte_admin()) with check (private.is_lacorte_admin());
grant select on public.lacorte_tv_music_control to anon, authenticated;
grant insert, update, delete on public.lacorte_tv_music_control to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('lacorte-tv-music','lacorte-tv-music',true,52428800,array['audio/mpeg','audio/mp4','audio/aac','audio/ogg','audio/wav','audio/x-wav','audio/flac'])
on conflict(id) do update set public=true,file_size_limit=52428800,allowed_mime_types=excluded.allowed_mime_types;
create policy "tv music files public read" on storage.objects for select to anon using (bucket_id='lacorte-tv-music');
create policy "tv music files admin insert" on storage.objects for insert to authenticated with check (bucket_id='lacorte-tv-music' and private.is_lacorte_admin());
create policy "tv music files admin update" on storage.objects for update to authenticated using (bucket_id='lacorte-tv-music' and private.is_lacorte_admin()) with check (bucket_id='lacorte-tv-music' and private.is_lacorte_admin());
create policy "tv music files admin delete" on storage.objects for delete to authenticated using (bucket_id='lacorte-tv-music' and private.is_lacorte_admin());

alter publication supabase_realtime add table public.lacorte_tv_music;
alter publication supabase_realtime add table public.lacorte_tv_music_control;