-- 043 — Round-off on receipts, and the warehouse sending stock without a request.
--  • Round-off: a receipt can settle a small leftover balance (invoice 21.640, paid 21.500 → 0.140 rounded off).
--    The leftover is booked Dr 5810 Round-off / Cr 1100 on the receipt (source 'roundoff', id = the receipt) and the
--    invoice is marked paid. Voiding the receipt undoes the round-off too. Limit: up to 1 (3-decimal currencies) or
--    10 (others), and never more than 5 % of the invoice.
--  • stock_send: the warehouse sends packing stock to a branch on its own — a request is made and dispatched in one go;
--    the branch receives it as usual.

insert into public.accounts (code, name, type, is_system, active) values ('5810', 'Round-off (discount allowed)', 'expense', true, true)
on conflict (code) do nothing;

alter table public.journal_entries drop constraint if exists journal_entries_source_check;
alter table public.journal_entries add constraint journal_entries_source_check check (source in (
    'invoice', 'payment', 'expense', 'manual', 'closing', 'void', 'purchase', 'supplier_payment', 'stock', 'cost', 'internal', 'transfer', 'loyalty', 'roundoff'));

alter table public.payments add column if not exists round_off numeric(14,3) not null default 0;

-- the most that may be rounded off on an invoice
create or replace function public.round_off_limit(p_currency text, p_total numeric) returns numeric
language sql immutable set search_path = public as $$
    select least(case when upper(p_currency) in ('OMR', 'BHD', 'KWD', 'JOD', 'TND', 'LYD', 'IQD') then 1 else 10 end, round(coalesce(p_total, 0) * 0.05, 3));
$$;

-- a receipt (payment_record) plus, if asked, the round-off of what is left on the invoice — one transaction
create or replace function public.payment_record_round(
    p_invoice_id bigint, p_amount numeric, p_method text, p_reference text, p_user_name text, p_account text default null
) returns jsonb
language plpgsql set search_path = public as $$
declare v_pay jsonb; i public.invoices%rowtype; v_left numeric; v_lim numeric; v_id bigint;
begin
    if p_invoice_id is null then raise exception 'Round-off is only for a receipt on an invoice.'; end if;
    v_pay := public.payment_record(p_invoice_id => p_invoice_id, p_amount => p_amount, p_method => p_method, p_reference => p_reference,
                                   p_user_name => p_user_name, p_account => p_account);
    v_id := (v_pay->>'id')::bigint;
    select * into i from public.invoices where id = p_invoice_id for update;
    v_left := round(i.total - i.paid, 3);
    if v_left <= 0 then return v_pay; end if;
    v_lim := public.round_off_limit(i.currency, i.total);
    if v_left > v_lim then raise exception 'Round-off is only for small differences (up to % %). % % is still due — record it as pending.', i.currency, v_lim, i.currency, v_left; end if;
    update public.payments set round_off = v_left where id = v_id;
    perform public.post_journal(current_date, i.branch_code, i.currency, 'roundoff', v_id, (v_pay->>'receipt_no') || ' round-off on ' || i.invoice_no, p_user_name,
        jsonb_build_array(jsonb_build_object('account', '5810', 'debit', v_left), jsonb_build_object('account', '1100', 'credit', v_left)));
    update public.invoices set paid = paid + v_left, status = 'paid' where id = i.id;
    return v_pay || jsonb_build_object('round_off', v_left);
end;
$$;

-- voiding a receipt takes back its round-off as well
create or replace function public.payment_void(p_id bigint, p_reason text, p_user_name text)
returns void
language plpgsql set search_path = public as $$
declare p public.payments%rowtype; v_back numeric;
begin
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for voiding.'; end if;
    select * into p from public.payments where id = p_id for update;
    if not found then raise exception 'Receipt not found.'; end if;
    if p.void then raise exception '% is already void.', p.receipt_no; end if;
    update public.payments set void = true, void_reason = trim(p_reason) where id = p_id;
    perform public.reverse_journal('payment', p_id, p_user_name, 'Void ' || p.receipt_no || ': ' || trim(p_reason));
    if coalesce(p.round_off, 0) > 0 then
        perform public.reverse_journal('roundoff', p_id, p_user_name, 'Void ' || p.receipt_no || ': round-off taken back');
    end if;
    v_back := p.amount + coalesce(p.round_off, 0);
    if p.invoice_id is not null then
        update public.invoices set paid = paid - v_back,
            status = case when paid - v_back <= 0 then 'unpaid' else 'partial' end
        where id = p.invoice_id and status <> 'void';
    end if;
end;
$$;

-- the warehouse sends stock to a branch without a request: p_lines = [{ product_id, qty, unit_price? }]
create or replace function public.stock_send(p_warehouse text, p_branch text, p_lines jsonb, p_notes text, p_user_name text)
returns jsonb
language plpgsql set search_path = public as $$
declare v_req jsonb; v_out jsonb;
begin
    if not exists (select 1 from public.branches where branch_code = p_branch) then raise exception 'Choose the branch to send to.'; end if;
    v_req := public.stock_request_create(p_branch, p_warehouse, p_lines, coalesce(nullif(trim(p_notes), ''), 'Sent by the warehouse'), p_user_name);
    update public.stock_requests set requested_by = p_user_name || ' (warehouse)' where id = (v_req->>'id')::bigint;
    v_out := public.stock_request_dispatch((v_req->>'id')::bigint, p_lines, p_user_name);
    return v_out || jsonb_build_object('id', (v_req->>'id')::bigint);
end;
$$;

revoke all on function public.round_off_limit(text, numeric) from public, anon, authenticated;
revoke all on function public.payment_record_round(bigint, numeric, text, text, text, text) from public, anon, authenticated;
revoke all on function public.payment_void(bigint, text, text) from public, anon, authenticated;
revoke all on function public.stock_send(text, text, jsonb, text, text) from public, anon, authenticated;
