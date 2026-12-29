-- Publish commercial media changes so the TV refreshes immediately.
do $publication$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='lacorte_tv_media') then
    alter publication supabase_realtime add table public.lacorte_tv_media;
  end if;
end;
$publication$;