-- Separate public read from admin-only reads and allow admin object removal.
drop policy if exists lacorte_tv_media_public_active_read on public.lacorte_tv_media;
drop policy if exists lacorte_tv_media_anon_active_read on public.lacorte_tv_media;
drop policy if exists lacorte_tv_media_authenticated_read on public.lacorte_tv_media;
create policy lacorte_tv_media_anon_active_read on public.lacorte_tv_media for select to anon using (active);
create policy lacorte_tv_media_authenticated_read on public.lacorte_tv_media for select to authenticated using (active or private.is_lacorte_admin());
create policy lacorte_tv_media_storage_admin_select on storage.objects for select to authenticated using (bucket_id='lacorte-tv-media' and private.is_lacorte_admin());