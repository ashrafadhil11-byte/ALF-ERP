-- 069: cartons sold inside an Al-Farha Online total. Their API sends one grand total and no cartons, so the invoice was
-- all freight and the carton stock never went down. This splits the cartons out of an invoice's freight line, or changes /
-- removes them again. The total, tax, payments and balance do not change.
--   income   freight (4000) → packing material sales (4020)
--   stock    leaves the invoice's branch at average cost (5050 / 1200); a changed carton goes back at the cost it left with
--   cash     a branch with a packing materials drawer: today's cash receipts move their carton part to 1001, unless today
--            is closed already. Receipts of earlier days are not touched (that cash was counted and sent as it was).
-- All stock moves stay kind 'sale' on the invoice, so voiding the invoice puts back exactly what is still out.
create or replace function public.invoice_set_cartons(p_invoice_id bigint, p_lines jsonb, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare
    i public.invoices%rowtype; p public.products%rowtype; l jsonb; n integer; m record; pay record;
    v_src integer; v_src_line jsonb; v_kept jsonb := '[]'; v_mats jsonb := '[]'; v_lines jsonb;
    v_old numeric := 0; v_new numeric := 0; v_gross numeric; v_qty numeric; v_rate numeric; v_amt numeric; v_acct text;
    v_diff numeric; v_back numeric := 0; v_cogs numeric := 0; v_moved numeric; v_want numeric;
begin
    select * into i from public.invoices where id = p_invoice_id for update;
    if not found then raise exception 'Invoice not found.'; end if;
    if i.status = 'void' then raise exception '% is void.', i.invoice_no; end if;

    -- the line the cartons come out of: the freight line (or the single charge line of an invoice made with a payment)
    select ord into v_src from jsonb_array_elements(i.lines) with ordinality x(v, ord)
     where v->>'kind' in ('freight', 'charge') and (v->>'qty')::numeric = 1
     order by (v->>'kind' = 'freight') desc, ord limit 1;
    if v_src is null then raise exception '% has no freight line to take the cartons from.', i.invoice_no; end if;
    v_src_line := i.lines->(v_src - 1);
    select coalesce(sum((v->>'amount')::numeric), 0) into v_old from jsonb_array_elements(i.lines) v where v->>'kind' = 'material';
    v_gross := (v_src_line->>'amount')::numeric + v_old;

    for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
        select * into p from public.products where id = nullif(l->>'product_id', '')::bigint and active;
        if not found then raise exception 'Choose a carton from the list.'; end if;
        v_qty := (l->>'qty')::numeric; v_rate := round((l->>'rate')::numeric, 3);
        if v_qty is null or v_qty <= 0 or v_rate is null or v_rate <= 0 then raise exception 'Enter the quantity and price of %.', p.name; end if;
        v_amt := round(v_qty * v_rate, 3);
        v_new := v_new + v_amt;
        v_mats := v_mats || jsonb_build_object('kind', 'material', 'description', p.name, 'qty', v_qty, 'rate', v_rate, 'amount', v_amt, 'product_id', p.id);
    end loop;
    if v_new >= v_gross then raise exception 'The cartons (% %) must be less than the freight total (% %).', i.currency, v_new, i.currency, v_gross; end if;

    n := 0;
    for l in select * from jsonb_array_elements(i.lines) loop
        n := n + 1;
        if n = v_src then v_kept := v_kept || (l || jsonb_build_object('rate', v_gross - v_new, 'amount', v_gross - v_new));
        elsif l->>'kind' <> 'material' then v_kept := v_kept || l; end if;
    end loop;
    v_lines := v_kept || v_mats;
    if v_lines = i.lines then return jsonb_build_object('invoice_no', i.invoice_no, 'cartons', v_new, 'changed', false); end if;
    update public.invoices set lines = v_lines where id = i.id;

    -- income
    v_acct := case v_src_line->>'kind' when 'charge' then '4030' else '4000' end;
    v_diff := v_new - v_old;
    if v_diff <> 0 then
        perform public.post_journal(current_date, i.branch_code, i.currency, 'invoice', i.id, i.invoice_no || ' cartons in the total', p_user_name,
            case when v_diff > 0 then jsonb_build_array(jsonb_build_object('account', v_acct, 'debit', v_diff), jsonb_build_object('account', '4020', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '4020', 'debit', -v_diff), jsonb_build_object('account', v_acct, 'credit', -v_diff)) end);
    end if;

    -- stock: put back what this invoice took, then take the new list
    for m in select product_id, -sum(qty) q, -sum(qty * unit_cost) c from public.stock_moves
              where ref_type = 'invoice' and ref_id = i.id and kind = 'sale' group by product_id having -sum(qty) > 0 loop
        perform public.stock_apply(i.branch_code, m.product_id, m.q, m.c / m.q, 'sale', 'invoice', i.id, i.invoice_no || ' cartons changed', p_user_name);
        v_back := v_back + round(m.c, 3);
    end loop;
    for l in select * from jsonb_array_elements(v_mats) loop
        if exists (select 1 from public.products where id = (l->>'product_id')::bigint and track_stock) then
            v_cogs := v_cogs + round((l->>'qty')::numeric * public.stock_apply(i.branch_code, (l->>'product_id')::bigint, -(l->>'qty')::numeric, null, 'sale', 'invoice', i.id, i.invoice_no, p_user_name), 3);
        end if;
    end loop;
    v_diff := v_cogs - v_back;
    if v_diff <> 0 then
        perform public.post_journal(current_date, i.branch_code, i.currency, 'invoice', i.id, i.invoice_no || ' cost of materials', p_user_name,
            case when v_diff > 0 then jsonb_build_array(jsonb_build_object('account', '5050', 'debit', v_diff), jsonb_build_object('account', '1200', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '1200', 'debit', -v_diff), jsonb_build_object('account', '5050', 'credit', -v_diff)) end);
    end if;

    -- packing materials cash: only today's cash receipts, and only while today is open
    if exists (select 1 from public.branches where branch_code = i.branch_code and materials_drawer)
       and not exists (select 1 from public.cash_closings where branch_code = i.branch_code and currency = i.currency and close_date = current_date) then
        for pay in select x.* from public.payments x where x.invoice_id = i.id and x.method = 'cash' and not x.void and x.branch_code = i.branch_code
                     and exists (select 1 from public.journal_entries e where e.source = 'payment' and e.source_id = x.id and e.entry_date = current_date) loop
            v_want := round(pay.amount * coalesce(public.invoice_material_share(i.id), 0), 3);
            select coalesce(sum(jl.debit - jl.credit), 0) into v_moved from public.journal_lines jl join public.journal_entries e on e.id = jl.entry_id
             where e.source = 'payment' and e.source_id = pay.id and jl.account_code = '1001';
            v_diff := v_want - v_moved;
            if v_diff <> 0 then
                perform public.post_journal(current_date, i.branch_code, i.currency, 'payment', pay.id, pay.receipt_no || ' packing materials cash', p_user_name,
                    case when v_diff > 0 then jsonb_build_array(jsonb_build_object('account', '1001', 'debit', v_diff), jsonb_build_object('account', '1000', 'credit', v_diff))
                         else jsonb_build_array(jsonb_build_object('account', '1000', 'debit', -v_diff), jsonb_build_object('account', '1001', 'credit', -v_diff)) end);
            end if;
        end loop;
    end if;
    return jsonb_build_object('invoice_no', i.invoice_no, 'cartons', v_new, 'freight', v_gross - v_new, 'changed', true);
end $$;
revoke all on function public.invoice_set_cartons(bigint, jsonb, text) from public, anon, authenticated;
