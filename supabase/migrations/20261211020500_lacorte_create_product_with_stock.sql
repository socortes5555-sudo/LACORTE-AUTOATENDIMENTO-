create function private.lacorte_admin_create_product_with_stock(
  p_product_id uuid, p_name text, p_description text, p_sku text, p_price numeric,
  p_commission_percent numeric, p_image_url text, p_stock integer, p_low_stock_threshold integer
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  created_id uuid;
  existing public.lacorte_products%rowtype;
begin
  if auth.uid() is null or not private.is_lacorte_admin() then
    raise exception 'Somente o administrador pode cadastrar produtos.';
  end if;
  if p_product_id is null or p_stock is null or p_stock not between 0 and 100000
    or p_low_stock_threshold is null or p_low_stock_threshold not between 0 and 100000 then
    raise exception 'Confira a quantidade inicial e o limite de estoque baixo.';
  end if;

  insert into public.lacorte_products
    (id,name,description,sku,price,commission_percent,image_url)
  values
    (p_product_id,p_name,p_description,p_sku,p_price,p_commission_percent,p_image_url)
  on conflict (id) do nothing
  returning id into created_id;

  if created_id is null then
    select * into existing from public.lacorte_products where id=p_product_id;
    if (existing.name,existing.description,existing.sku,existing.price,existing.commission_percent,existing.image_url)
      is distinct from (p_name,p_description,p_sku,p_price,p_commission_percent,p_image_url) then
      raise exception 'Este cadastro já foi feito. Feche o formulário e atualize a lista.';
    end if;
  else
    perform private.lacorte_admin_set_product_stock(p_product_id,0,p_stock,p_low_stock_threshold);
  end if;
  return p_product_id;
end $$;

create function public.lacorte_admin_create_product_with_stock(
  p_product_id uuid, p_name text, p_description text, p_sku text, p_price numeric,
  p_commission_percent numeric, p_image_url text, p_stock integer, p_low_stock_threshold integer
) returns uuid language sql security invoker set search_path='' as $$
  select private.lacorte_admin_create_product_with_stock(
    p_product_id,p_name,p_description,p_sku,p_price,p_commission_percent,p_image_url,p_stock,p_low_stock_threshold
  )
$$;

revoke all on function private.lacorte_admin_create_product_with_stock(uuid,text,text,text,numeric,numeric,text,integer,integer),
  public.lacorte_admin_create_product_with_stock(uuid,text,text,text,numeric,numeric,text,integer,integer) from public, anon, authenticated;
grant execute on function private.lacorte_admin_create_product_with_stock(uuid,text,text,text,numeric,numeric,text,integer,integer),
  public.lacorte_admin_create_product_with_stock(uuid,text,text,text,numeric,numeric,text,integer,integer) to authenticated;
