-- Estrutura para vendas avulsas de produtos, independente da fila de serviços.
-- Executar somente após revisão e homologação das permissões e do checkout.
alter table public.lacorte_products add column if not exists image_url text;
create table if not exists public.lacorte_product_sales (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid,
 customer_name text not null check(length(trim(customer_name)) between 2 and 160),
 sold_by uuid not null references auth.users(id),
 payment_method text not null check(payment_method in ('pix','dinheiro','credito','debito')),
 total_amount numeric(12,2) not null check(total_amount >= 0),
 created_at timestamptz not null default now()
);
create table if not exists public.lacorte_product_sale_items (
 id uuid primary key default gen_random_uuid(),
 sale_id uuid not null references public.lacorte_product_sales(id) on delete restrict,
 product_id uuid not null references public.lacorte_products(id),
 product_name_snapshot text not null,
 sku_snapshot text,
 quantity integer not null check(quantity > 0),
 unit_price numeric(12,2) not null check(unit_price >= 0),
 line_total numeric(12,2) not null check(line_total >= 0)
);
create index if not exists lacorte_product_sales_created_at_idx on public.lacorte_product_sales(created_at desc);
create index if not exists lacorte_product_sales_customer_idx on public.lacorte_product_sales(customer_id);
create index if not exists lacorte_product_sale_items_sale_idx on public.lacorte_product_sale_items(sale_id);
alter table public.lacorte_product_sales enable row level security;
alter table public.lacorte_product_sale_items enable row level security;
-- Sem políticas de acesso direto: operações de venda deverão passar por RPC autenticada e transacional.
revoke all on public.lacorte_product_sales,public.lacorte_product_sale_items from anon,authenticated;
