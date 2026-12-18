create or replace function private.lacorte_edit_product_sale_barber(
  p_sale_id uuid,
  p_barber_id text
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_sale public.lacorte_product_sales%rowtype;
  v_barber public.barbers%rowtype;
  v_rate numeric(5,2);
begin
  if auth.uid() is null or not private.is_lacorte_admin() then
    raise exception 'Acesso restrito ao administrador.';
  end if;

  if p_sale_id is null or p_barber_id is null then
    raise exception 'Selecione a venda e o barbeiro responsável.';
  end if;

  select * into v_sale
  from public.lacorte_product_sales
  where id=p_sale_id
  for update;

  if not found then
    raise exception 'Venda de produto não encontrada.';
  end if;

  if v_sale.settlement_id is not null then
    raise exception 'Esta venda já teve a comissão quitada e não pode ser alterada.';
  end if;

  select * into v_barber
  from public.barbers
  where id=p_barber_id and active=true;

  if not found then
    raise exception 'O barbeiro selecionado não está ativo.';
  end if;

  v_rate := case when coalesce(v_barber.product_sales_enabled,false) then 5 else 0 end;

  update public.lacorte_product_sales
  set barber_id=v_barber.id,
      commission_percent=v_rate
  where id=v_sale.id;

  return jsonb_build_object(
    'sale_id',v_sale.id,
    'barber_id',v_barber.id,
    'barber_name',v_barber.name,
    'commission_percent',v_rate
  );
end;
$$;

revoke all on function private.lacorte_edit_product_sale_barber(uuid,text) from public, anon;
grant execute on function private.lacorte_edit_product_sale_barber(uuid,text) to authenticated;

create or replace function public.lacorte_edit_product_sale_barber(
  p_sale_id uuid,
  p_barber_id text
) returns jsonb
language sql
security invoker
set search_path=''
as $$
  select private.lacorte_edit_product_sale_barber(p_sale_id,p_barber_id);
$$;

revoke all on function public.lacorte_edit_product_sale_barber(uuid,text) from public, anon;
grant execute on function public.lacorte_edit_product_sale_barber(uuid,text) to authenticated;
