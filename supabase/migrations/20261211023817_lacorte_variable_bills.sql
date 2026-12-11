create table public.lacorte_variable_bills (
  id uuid primary key,
  description text not null check (char_length(btrim(description)) between 1 and 120),
  amount_cents integer not null check (amount_cents between 1 and 99999999),
  due_on date not null
);

create index lacorte_variable_bills_due_on_idx on public.lacorte_variable_bills (due_on, id);

alter table public.lacorte_variable_bills enable row level security;
revoke all on public.lacorte_variable_bills from public, anon, authenticated;
grant select, insert on public.lacorte_variable_bills to authenticated;

create policy lacorte_variable_bills_admin_read on public.lacorte_variable_bills
  for select to authenticated using ((select private.is_lacorte_admin()));
create policy lacorte_variable_bills_admin_insert on public.lacorte_variable_bills
  for insert to authenticated with check ((select private.is_lacorte_admin()));

alter table public.lacorte_expenses
  add column variable_bill_id uuid unique references public.lacorte_variable_bills(id),
  add constraint lacorte_expenses_single_bill_type
    check (variable_bill_id is null or fixed_bill_id is null);

notify pgrst, 'reload schema';
