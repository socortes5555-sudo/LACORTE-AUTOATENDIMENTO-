-- DRAFT ONLY: not a production migration.
-- Creates a separate claim record for a confirmed email account.
-- Does not assign customers.user_id, copy historical data, grant plans,
-- or indicate whether a CPF/phone combination exists in the customer list.
begin;
create table if not exists private.lacorte_online_identity_claims (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cpf text not null check (cpf ~ '^[0-9]{11}$'),
  phone text not null check (phone ~ '^[0-9]{10,11}$'),
  created_at timestamptz not null default now()
);
alter table private.lacorte_online_identity_claims enable row level security;
revoke all on private.lacorte_online_identity_claims from public, anon, authenticated;

create or replace function private.lacorte_submit_online_identity_claim(p_cpf text,p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_cpf text;
  v_phone text;
begin
  if v_user is null or not exists(select 1 from auth.users u where u.id=v_user and u.email_confirmed_at is not null) then
    raise exception 'Confirme seu e-mail primeiro.';
  end if;
  v_cpf := private.lacorte_normalize_cpf(p_cpf);
  v_phone := regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  if left(v_phone,2)='55' and length(v_phone) in (12,13) then v_phone:=substring(v_phone from 3); end if;
  if length(v_phone) not in (10,11) then raise exception 'Informe o telefone com DDD.'; end if;
  -- Immutable self-reported identifiers until a separately authorized process reviews them.
  insert into private.lacorte_online_identity_claims(user_id,cpf,phone)
  values(v_user,v_cpf,v_phone) on conflict(user_id) do nothing;
end
$$;
revoke all on function private.lacorte_submit_online_identity_claim(text,text) from public, anon, authenticated;
-- Only the invoker wrapper can be called by the authenticated client.
grant execute on function private.lacorte_submit_online_identity_claim(text,text) to authenticated;
create or replace function public.lacorte_submit_online_identity_claim(p_cpf text,p_phone text)
returns void language sql security invoker set search_path = '' as $$
  select private.lacorte_submit_online_identity_claim(p_cpf,p_phone)
$$;
revoke all on function public.lacorte_submit_online_identity_claim(text,text) from public, anon;
grant execute on function public.lacorte_submit_online_identity_claim(text,text) to authenticated;
commit;
