create table if not exists public.lacorte_online_profile_photos (user_id uuid primary key references auth.users(id) on delete cascade, photo text not null check (length(photo) <= 300000 and photo like 'data:image/jpeg;base64,%'));
alter table public.lacorte_online_profile_photos enable row level security;
revoke all on public.lacorte_online_profile_photos from public, anon;
grant select,insert,update,delete on public.lacorte_online_profile_photos to authenticated;
create policy "own profile photo read" on public.lacorte_online_profile_photos for select to authenticated using ((select auth.uid())=user_id);
create policy "own profile photo insert" on public.lacorte_online_profile_photos for insert to authenticated with check ((select auth.uid())=user_id);
create policy "own profile photo update" on public.lacorte_online_profile_photos for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy "own profile photo delete" on public.lacorte_online_profile_photos for delete to authenticated using ((select auth.uid())=user_id);