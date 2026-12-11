create table public.lacorte_fixed_bills (
  id uuid primary key,
  description text not null check (char_length(btrim(description)) between 1 and 120),
  amount_cents integer not null check (amount_cents between 1 and 99999999),
  due_day smallint not null check (due_day between 1 and 31),
  starts_on date not null check (extract(day from starts_on) = 1)
);

create table public.lacorte_expenses (
  id uuid primary key,
  description text not null check (char_length(btrim(description)) between 1 and 120),
  amount_cents integer not null check (amount_cents between 1 and 99999999),
  payment_method text not null check (payment_method in ('dinheiro', 'pix', 'debito', 'credito')),
  paid_on date not null,
  fixed_bill_id uuid references public.lacorte_fixed_bills(id),
  bill_month date,
  check ((fixed_bill_id is null and bill_month is null) or
         (fixed_bill_id is not null and bill_month is not null and extract(day from bill_month) = 1)),
  unique (fixed_bill_id, bill_month)
);

create index lacorte_expenses_paid_on_idx on public.lacorte_expenses (paid_on desc, id);
create index lacorte_expenses_bill_month_idx on public.lacorte_expenses (bill_month) where bill_month is not null;
create index lacorte_fixed_bills_starts_on_idx on public.lacorte_fixed_bills (starts_on);

alter table public.lacorte_fixed_bills enable row level security;
alter table public.lacorte_expenses enable row level security;

revoke all on public.lacorte_fixed_bills, public.lacorte_expenses from public, anon, authenticated;
grant select, insert on public.lacorte_fixed_bills, public.lacorte_expenses to authenticated;

create policy lacorte_fixed_bills_admin_read on public.lacorte_fixed_bills
  for select to authenticated using ((select private.is_lacorte_admin()));
create policy lacorte_fixed_bills_admin_insert on public.lacorte_fixed_bills
  for insert to authenticated with check ((select private.is_lacorte_admin()));
create policy lacorte_expenses_admin_read on public.lacorte_expenses
  for select to authenticated using ((select private.is_lacorte_admin()));
create policy lacorte_expenses_admin_insert on public.lacorte_expenses
  for insert to authenticated with check (
    (select private.is_lacorte_admin()) and
    (paid_on <= (now() at time zone 'America/Sao_Paulo')::date) and
    (fixed_bill_id is null or exists (
      select 1 from public.lacorte_fixed_bills bill
      where bill.id = fixed_bill_id and bill.starts_on <= bill_month
    ))
  );
