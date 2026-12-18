create or replace function private.lacorte_barber_product_sales_report(
  p_barber_id text,
  p_start date,
  p_end date
) returns table(
  id uuid,
  customer_name text,
  product_name text,
  product_code text,
  quantity integer,
  unit_price numeric,
  total_amount numeric,
  payment_method text,
  created_at timestamptz,
  commission_amount numeric,
  settlement_id uuid
)
language plpgsql
stable
security definer
set search_path=''
as $$
begin
  if auth.uid() is null or p_barber_id is null
    or not private.is_lacorte_barber(p_barber_id) then
    raise exception 'Acesso restrito ao barbeiro responsável.';
  end if;
  if p_start is null or p_end is null or p_start>p_end then
    raise exception 'Período inválido.';
  end if;

  return query
  select s.id,s.customer_name,s.product_name,s.product_code,s.quantity,
         s.unit_price,s.total_amount,s.payment_method,s.created_at,
         s.commission_amount,s.settlement_id
  from public.lacorte_product_sales s
  where s.barber_id=p_barber_id
    and s.created_at >= (p_start::timestamp at time zone 'America/Sao_Paulo')
    and s.created_at < ((p_end+1)::timestamp at time zone 'America/Sao_Paulo')
  order by s.created_at desc,s.id desc;
end;
$$;

revoke all on function private.lacorte_barber_product_sales_report(text,date,date) from public,anon;
grant execute on function private.lacorte_barber_product_sales_report(text,date,date) to authenticated;

create or replace function public.lacorte_barber_product_sales_report(
  p_barber_id text,p_start date,p_end date
) returns table(
  id uuid,customer_name text,product_name text,product_code text,quantity integer,
  unit_price numeric,total_amount numeric,payment_method text,created_at timestamptz,
  commission_amount numeric,settlement_id uuid
)
language sql stable security invoker set search_path='' as $$
  select * from private.lacorte_barber_product_sales_report(p_barber_id,p_start,p_end);
$$;

revoke all on function public.lacorte_barber_product_sales_report(text,date,date) from public,anon;
grant execute on function public.lacorte_barber_product_sales_report(text,date,date) to authenticated;
