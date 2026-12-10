-- Product images use stable URLs; the upload permission stays with administrators.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lacorte-product-photos', 'lacorte-product-photos', true, 1100000, array['image/webp']);

create policy lacorte_product_photos_admin_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'lacorte-product-photos'
  and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$'
  and (select private.is_lacorte_admin())
);
