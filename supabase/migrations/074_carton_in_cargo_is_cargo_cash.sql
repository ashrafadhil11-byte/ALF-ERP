-- 074: cash paid on a cargo invoice stays in cargo cash, also when a carton is on that invoice.
-- Only an invoice of packing materials alone (a counter sale) goes to packing materials cash.
create or replace function public.invoice_material_share(p_invoice_id bigint)
returns numeric language sql stable set search_path to 'public' as $$
    select case when i.total > 0
                 and exists (select 1 from jsonb_array_elements(i.lines) l where l->>'kind' = 'material' and (l->>'amount')::numeric > 0)
                 and not exists (select 1 from jsonb_array_elements(i.lines) l
                                 where l->>'kind' is distinct from 'material' and coalesce((l->>'amount')::numeric, 0) <> 0)
                then 1 else 0 end::numeric
    from public.invoices i where i.id = p_invoice_id
$$;
revoke all on function public.invoice_material_share(bigint) from public, anon, authenticated;
