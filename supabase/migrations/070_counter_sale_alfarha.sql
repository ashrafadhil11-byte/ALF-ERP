-- 070: counter sale of cartons to an Al-Farha Online order. The customer already paid for them inside the online total, so
-- no cash and no new invoice.
--   with an AWB     invoice_add_cartons: added to the cartons already on that order's invoice (its total stays the same)
--   without an AWB  carton_total_sale: one record (CTN-…) for the branch; income moves freight (4000) → packing material
--                   sales (4020) and the stock goes down. carton_total_void undoes it.
create table if not exists public.carton_sales (
    id bigint generated always as identity primary key,
    sale_no text not null unique,
    branch_code text not null references public.branches(branch_code),
    currency text not null,
    lines jsonb not null,
    total numeric not null check (total > 0),
    void boolean not null default false,
    void_reason text,
    voided_at timestamptz,
    voided_by_name text,
    created_at timestamptz not null default now(),
    created_by_name text
);
create index if not exists carton_sales_branch_idx on public.carton_sales (branch_code, created_at desc);
alter table public.carton_sales enable row level security;
revoke all on public.carton_sales from anon, authenticated;

-- its own journal source: 'stock' entries carry the product id, so reversing by id would touch stock counts
alter table public.journal_entries drop constraint if exists journal_entries_source_check;
alter table public.journal_entries add constraint journal_entries_source_check check (source = any (array['invoice', 'payment', 'expense',
    'manual', 'closing', 'void', 'purchase', 'supplier_payment', 'stock', 'cost', 'internal', 'transfer', 'loyalty', 'roundoff', 'opening', 'cartons']));

create or replace function public.invoice_add_cartons(p_invoice_id bigint, p_lines jsonb, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_lines jsonb; v_all jsonb;
begin
    if coalesce(jsonb_array_length(p_lines), 0) = 0 then raise exception 'Add at least one item.'; end if;
    select lines into v_lines from public.invoices where id = p_invoice_id for update;
    if not found then raise exception 'Invoice not found.'; end if;
    select jsonb_agg(jsonb_build_object('product_id', pid, 'rate', rate, 'qty', qty)) into v_all from (
        select v->>'product_id' pid, round((v->>'rate')::numeric, 3) rate, sum((v->>'qty')::numeric) qty
        from (select v from jsonb_array_elements(v_lines) v where v->>'kind' = 'material' union all select v from jsonb_array_elements(p_lines) v) x
        group by 1, 2 order by 1, 2) y;
    return public.invoice_set_cartons(p_invoice_id, v_all, p_user_name);
end $$;

create or replace function public.carton_total_sale(p_branch text, p_currency text, p_lines jsonb, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare l jsonb; p public.products%rowtype; v_qty numeric; v_rate numeric; v_lines jsonb := '[]'; v_total numeric := 0; v_cogs numeric := 0; v_id bigint; v_no text;
begin
    for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
        select * into p from public.products where id = nullif(l->>'product_id', '')::bigint and active;
        if not found then raise exception 'Choose a packing material from the list.'; end if;
        v_qty := (l->>'qty')::numeric; v_rate := round((l->>'rate')::numeric, 3);
        if v_qty is null or v_qty <= 0 or v_rate is null or v_rate <= 0 then raise exception 'Enter the quantity and price of %.', p.name; end if;
        v_lines := v_lines || jsonb_build_object('product_id', p.id, 'description', p.name, 'qty', v_qty, 'rate', v_rate, 'amount', round(v_qty * v_rate, 3));
        v_total := v_total + round(v_qty * v_rate, 3);
    end loop;
    if v_total <= 0 then raise exception 'Add at least one item.'; end if;
    v_no := public.next_doc_no(p_branch, 'CTN');
    insert into public.carton_sales (sale_no, branch_code, currency, lines, total, created_by_name)
    values (v_no, p_branch, upper(p_currency), v_lines, v_total, p_user_name) returning id into v_id;
    perform public.post_journal(current_date, p_branch, p_currency, 'cartons', v_id, v_no || ' cartons in the Al-Farha total', p_user_name,
        jsonb_build_array(jsonb_build_object('account', '4000', 'debit', v_total), jsonb_build_object('account', '4020', 'credit', v_total)));
    for l in select * from jsonb_array_elements(v_lines) loop
        if exists (select 1 from public.products where id = (l->>'product_id')::bigint and track_stock) then
            v_cogs := v_cogs + round((l->>'qty')::numeric * public.stock_apply(p_branch, (l->>'product_id')::bigint, -(l->>'qty')::numeric, null, 'sale', 'cartons', v_id, v_no || ' Al-Farha total', p_user_name), 3);
        end if;
    end loop;
    if v_cogs > 0 then
        perform public.post_journal(current_date, p_branch, p_currency, 'cartons', v_id, v_no || ' cost of materials', p_user_name,
            jsonb_build_array(jsonb_build_object('account', '5050', 'debit', v_cogs), jsonb_build_object('account', '1200', 'credit', v_cogs)));
    end if;
    return jsonb_build_object('id', v_id, 'sale_no', v_no, 'total', v_total, 'currency', upper(p_currency));
end $$;

create or replace function public.carton_total_void(p_id bigint, p_reason text, p_user_name text)
returns void language plpgsql set search_path to 'public' as $$
declare s public.carton_sales%rowtype; m public.stock_moves%rowtype;
begin
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for voiding.'; end if;
    select * into s from public.carton_sales where id = p_id for update;
    if not found then raise exception 'Not found.'; end if;
    if s.void then raise exception '% is already void.', s.sale_no; end if;
    update public.carton_sales set void = true, void_reason = trim(p_reason), voided_at = now(), voided_by_name = p_user_name where id = p_id;
    perform public.reverse_journal('cartons', p_id, p_user_name, 'Void ' || s.sale_no || ': ' || trim(p_reason));
    for m in select * from public.stock_moves where ref_type = 'cartons' and ref_id = p_id and kind = 'sale' loop
        perform public.stock_apply(m.branch_code, m.product_id, -m.qty, m.unit_cost, 'void', 'cartons', p_id, 'Void ' || s.sale_no, p_user_name);
    end loop;
end $$;
revoke all on function public.invoice_add_cartons(bigint, jsonb, text) from public, anon, authenticated;
revoke all on function public.carton_total_sale(text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.carton_total_void(bigint, text, text) from public, anon, authenticated;
