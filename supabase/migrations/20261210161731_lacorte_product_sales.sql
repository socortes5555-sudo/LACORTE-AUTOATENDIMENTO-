alter table public.lacorte_products add column image_url text
  check (image_url is null or (length(image_url) <= 2048 and image_url ~* '^https://[^[:space:]]+$'));
grant insert (image_url), update (image_url) on public.lacorte_products to authenticated;

create table public.lacorte_product_sales (
  id uuid primary key,
  customer_id uuid not null references public.customers(id) on delete restrict,
  customer_name text not null,
  sold_by uuid not null references auth.users(id) on delete restrict,
  product_id uuid not null references public.lacorte_products(id) on delete restrict,
  product_name text not null,
  product_code text not null,
  quantity integer not null check (quantity between 1 and 99),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  total_amount numeric(12,2) generated always as (quantity * unit_price) stored,
  payment_method text not null check (payment_method in ('pix','dinheiro','credito','debito')),
  created_at timestamptz not null default now()
);
create index lacorte_product_sales_created_idx on public.lacorte_product_sales(created_at desc);
create index lacorte_product_sales_seller_idx on public.lacorte_product_sales(sold_by,created_at desc);
create index lacorte_product_sales_customer_idx on public.lacorte_product_sales(customer_id);
create index lacorte_product_sales_product_idx on public.lacorte_product_sales(product_id);
alter table public.lacorte_product_sales enable row level security;
revoke all on public.lacorte_product_sales from public,anon,authenticated;
grant select on public.lacorte_product_sales to authenticated;
create policy lacorte_product_sales_staff_read on public.lacorte_product_sales for select to authenticated
  using ((select private.is_lacorte_admin()) or
    (sold_by = (select auth.uid()) and (select private.is_lacorte_staff())));

create function private.lacorte_record_product_sale(
  p_request_id uuid, p_customer_id uuid, p_product_id uuid, p_quantity integer,
  p_unit_price numeric, p_payment_method text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  seller uuid := auth.uid();
  buyer_name text;
  product public.lacorte_products%rowtype;
  sale public.lacorte_product_sales%rowtype;
begin
  if not private.lacorte_walkin_staff_allowed() then
    raise exception 'Acesso restrito à equipe ativa.';
  end if;
  if p_request_id is null or p_customer_id is null or p_product_id is null
    or p_quantity is null or p_quantity not between 1 and 99
    or p_unit_price is null or p_unit_price < 0 or p_payment_method is null
    or p_payment_method not in ('pix','dinheiro','credito','debito') then
    raise exception 'Confira o cliente, o produto, a quantidade e a forma de pagamento.';
  end if;

  -- Serialize retries before touching inventory. The primary key also guards uniqueness.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lacorte_product_sale:'||p_request_id::text,0));
  select * into sale from public.lacorte_product_sales where id=p_request_id;
  if found then
    if (sale.sold_by,sale.customer_id,sale.product_id,sale.quantity,sale.unit_price,sale.payment_method)
      is distinct from (seller,p_customer_id,p_product_id,p_quantity,p_unit_price,p_payment_method) then
      raise exception 'Este identificador já pertence a outra venda.';
    end if;
    return jsonb_build_object('sale_id',sale.id,'total_amount',sale.total_amount);
  end if;

  select trim(concat_ws(' ',c.first_name,c.last_name)) into buyer_name
    from public.customers c where c.id=p_customer_id and c.deleted_at is null for no key update;
  if not found then raise exception 'Cadastro não encontrado ou removido.'; end if;

  select * into product from public.lacorte_products
    where id=p_product_id and active and sku is not null for update;
  if not found then raise exception 'Produto indisponível. Confira o código cadastrado.'; end if;
  if product.price <> p_unit_price then raise exception 'O preço mudou. Busque o código novamente.'; end if;
  if product.stock_quantity < p_quantity then raise exception 'Estoque insuficiente. Busque o código novamente.'; end if;

  insert into public.lacorte_product_sales
    (id,customer_id,customer_name,sold_by,product_id,product_name,product_code,quantity,unit_price,payment_method)
    values (p_request_id,p_customer_id,buyer_name,seller,product.id,product.name,product.sku,p_quantity,product.price,p_payment_method)
    returning * into sale;
  update public.lacorte_products set stock_quantity=stock_quantity-p_quantity where id=product.id;
  insert into public.lacorte_product_stock_movements(product_id,quantity_delta,reason,created_by)
    values (product.id,-p_quantity,'Venda avulsa #'||sale.id::text,seller);
  return jsonb_build_object('sale_id',sale.id,'total_amount',sale.total_amount);
end $$;

create function public.lacorte_record_product_sale(
  p_request_id uuid, p_customer_id uuid, p_product_id uuid, p_quantity integer,
  p_unit_price numeric, p_payment_method text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.lacorte_record_product_sale(p_request_id,p_customer_id,p_product_id,p_quantity,p_unit_price,p_payment_method)
$$;
revoke all on function private.lacorte_record_product_sale(uuid,uuid,uuid,integer,numeric,text) from public,anon,authenticated;
revoke all on function public.lacorte_record_product_sale(uuid,uuid,uuid,integer,numeric,text) from public,anon,authenticated;
grant execute on function private.lacorte_record_product_sale(uuid,uuid,uuid,integer,numeric,text) to authenticated;
grant execute on function public.lacorte_record_product_sale(uuid,uuid,uuid,integer,numeric,text) to authenticated;

create function public.lacorte_find_sale_product(p_code text)
returns table(id uuid, name text, sku text, description text, image_url text, price numeric, stock_quantity integer)
language sql stable security invoker set search_path='' as $$
  select p.id,p.name,p.sku,p.description,p.image_url,p.price,p.stock_quantity
  from public.lacorte_products p
  where p.active and lower(btrim(p.sku))=lower(btrim(p_code))
$$;
revoke all on function public.lacorte_find_sale_product(text) from public,anon,authenticated;
grant execute on function public.lacorte_find_sale_product(text) to authenticated;
