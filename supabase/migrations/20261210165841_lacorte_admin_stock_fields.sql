alter table public.lacorte_products add column low_stock_threshold integer not null default 3
  check (low_stock_threshold between 0 and 100000);

create function private.lacorte_admin_set_product_stock(
  p_product_id uuid, p_expected_stock integer, p_stock integer, p_low_stock_threshold integer
) returns integer
language plpgsql security definer set search_path=''
as $$
declare
  current_stock integer;
begin
  if auth.uid() is null or not private.is_lacorte_admin() then
    raise exception 'Somente o administrador pode alterar o estoque.';
  end if;
  if p_stock is null or p_stock < 0 or p_expected_stock is null or p_expected_stock < 0
      or (p_low_stock_threshold is not null and p_low_stock_threshold not between 0 and 100000) then
    raise exception 'Confira o estoque atual e o limite de estoque baixo.';
  end if;

  select stock_quantity into current_stock from public.lacorte_products
    where id=p_product_id for update;
  if not found then raise exception 'Produto não encontrado.'; end if;

  if p_stock <> p_expected_stock and p_stock <> current_stock then
    if current_stock <> p_expected_stock then
      raise exception 'O estoque mudou desde que você abriu a página. Atualize a lista e confira o saldo.'
        using errcode='40001';
    end if;
    current_stock := private.lacorte_admin_adjust_product_stock_internal(
      p_product_id,p_stock-current_stock,'Ajuste de estoque'
    );
  end if;

  if p_low_stock_threshold is not null then
    update public.lacorte_products set low_stock_threshold=p_low_stock_threshold
      where id=p_product_id and low_stock_threshold<>p_low_stock_threshold;
  end if;
  return current_stock;
end;
$$;

create function public.lacorte_admin_set_product_stock(
  p_product_id uuid, p_expected_stock integer, p_stock integer, p_low_stock_threshold integer
) returns integer
language sql security invoker set search_path=''
as $$
  select private.lacorte_admin_set_product_stock(p_product_id,p_expected_stock,p_stock,p_low_stock_threshold);
$$;

revoke all on function private.lacorte_admin_set_product_stock(uuid,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.lacorte_admin_set_product_stock(uuid,integer,integer,integer) from public,anon,authenticated;
grant execute on function private.lacorte_admin_set_product_stock(uuid,integer,integer,integer) to authenticated;
grant execute on function public.lacorte_admin_set_product_stock(uuid,integer,integer,integer) to authenticated;
