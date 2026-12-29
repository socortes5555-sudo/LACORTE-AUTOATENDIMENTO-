alter table public.lacorte_jose_advances
  add column if not exists settled_at timestamptz null;

create policy lacorte_jose_advances_admin_update
  on public.lacorte_jose_advances
  for update
  to authenticated
  using ((select private.is_lacorte_admin()))
  with check ((select private.is_lacorte_admin()));
