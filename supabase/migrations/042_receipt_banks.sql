-- 042: card and bank-transfer receipts go into a chosen company bank account.
--
-- * money_accounts.pos: the bank has a card machine (POS) — only those can take card payments.
-- * payments.bank_account: the ledger account (1021–1049) the money went into.
-- * A branch receipt into a Main Office bank is booked like a transfer:
--       branch books       Dr 2060 Due to main office   / Cr 1100 Customers
--       Main Office books  Dr <bank>                    / Cr 1160 Due from branches
--   so the bank balance and statement show it, and the branch is credited. reverse_journal undoes both on a void.
-- * No bank given (Al-Farha Online orders, old screens): as before, 1010 card / 1020 bank.

alter table public.money_accounts add column if not exists pos boolean not null default false;
alter table public.payments add column if not exists bank_account text references public.accounts (code);

-- ---------- add / edit a bank account ----------
drop function if exists public.bank_account_add(text, text, text, text, text);
create or replace function public.bank_account_add(p_branch text, p_name text, p_bank text, p_account_no text, p_user_name text, p_pos boolean default false)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_code text; v_id bigint;
begin
    if coalesce(trim(p_name), '') = '' then raise exception 'Give the account a name (e.g. Bank Muscat — current).'; end if;
    if not exists (select 1 from public.branches where branch_code = p_branch) then raise exception 'Unknown location %.', p_branch; end if;
    select c::text into v_code from generate_series(1021, 1049) c where not exists (select 1 from public.accounts where code = c::text) order by c limit 1;
    if v_code is null then raise exception 'No more bank account numbers free (1021–1049).'; end if;
    insert into public.accounts (code, name, type, is_system, active) values (v_code, 'Bank — ' || trim(p_name), 'asset', true, true);
    insert into public.money_accounts (branch_code, account_code, name, bank_name, account_no, currency, created_by_name, pos)
    values (p_branch, v_code, trim(p_name), nullif(trim(p_bank), ''), nullif(trim(p_account_no), ''), public.branch_currency(p_branch), p_user_name, coalesce(p_pos, false))
    returning id into v_id;
    return jsonb_build_object('id', v_id, 'account_code', v_code);
end $$;
revoke all on function public.bank_account_add(text, text, text, text, text, boolean) from public, anon, authenticated;

create or replace function public.bank_account_edit(p_code text, p_name text, p_bank text, p_account_no text, p_pos boolean, p_active boolean)
returns jsonb language plpgsql set search_path to 'public' as $$
begin
    if coalesce(trim(p_name), '') = '' then raise exception 'Give the account a name.'; end if;
    update public.money_accounts set name = trim(p_name), bank_name = nullif(trim(p_bank), ''), account_no = nullif(trim(p_account_no), ''),
        pos = coalesce(p_pos, pos), active = coalesce(p_active, active)
    where account_code = p_code;
    if not found then raise exception 'Bank account not found.'; end if;
    update public.accounts set name = 'Bank — ' || trim(p_name) where code = p_code;
    return jsonb_build_object('account_code', p_code);
end $$;
revoke all on function public.bank_account_edit(text, text, text, text, boolean, boolean) from public, anon, authenticated;

-- the banks a location can take card / transfer payments into: its own and Main Office's, same currency
create or replace function public.receive_accounts(p_branch text)
returns jsonb language sql stable set search_path to 'public' as $$
    select coalesce(jsonb_agg(jsonb_build_object('account_code', m.account_code, 'name', m.name, 'bank_name', m.bank_name, 'pos', m.pos,
                                                 'main_office', m.branch_code = public.main_office_code()) order by m.branch_code <> p_branch, m.name), '[]')
    from public.money_accounts m
    where m.active and (m.branch_code = p_branch or m.branch_code = public.main_office_code())
      and upper(m.currency) = public.branch_currency(p_branch)
$$;
revoke all on function public.receive_accounts(text) from public, anon, authenticated;

-- ---------- receipts ----------
drop function if exists public.payment_record(bigint, numeric, text, text, text, text, text, text, text);
create or replace function public.payment_record(
    p_invoice_id bigint, p_amount numeric, p_method text, p_reference text, p_user_name text, p_branch text default null,
    p_currency text default null, p_customer_name text default null, p_customer_phone text default null, p_account text default null
) returns jsonb
language plpgsql set search_path = public as $$
declare
    i public.invoices%rowtype; v_no text; v_id bigint; v_amt numeric := round(p_amount, 3); v_branch text; v_cur text;
    m public.money_accounts%rowtype; v_acct text := nullif(trim(p_account), '');
begin
    if v_amt is null or v_amt <= 0 then raise exception 'Enter an amount above zero.'; end if;
    if p_method not in ('cash', 'card', 'bank') then raise exception 'Payment method must be cash, card or bank.'; end if;
    if p_invoice_id is not null then
        select * into i from public.invoices where id = p_invoice_id for update;
        if not found then raise exception 'Invoice not found.'; end if;
        if i.status = 'void' then raise exception 'Invoice % is void.', i.invoice_no; end if;
        if v_amt > i.total - i.paid then raise exception 'Amount is more than the balance due (% %).', i.currency, i.total - i.paid; end if;
        v_branch := i.branch_code; v_cur := i.currency;
    else
        v_branch := p_branch; v_cur := upper(p_currency);
    end if;
    if p_method = 'cash' then v_acct := null; end if;
    if v_acct is not null then
        select * into m from public.money_accounts where account_code = v_acct and active;
        if not found then raise exception 'Choose one of the company bank accounts.'; end if;
        if m.branch_code <> v_branch and m.branch_code is distinct from public.main_office_code() then raise exception 'That bank account belongs to another branch.'; end if;
        if upper(m.currency) <> upper(v_cur) then raise exception '% is a % account.', m.name, m.currency; end if;
        if p_method = 'card' and not m.pos then raise exception '% has no card machine.', m.name; end if;
    end if;
    v_no := public.next_doc_no(v_branch, 'RCT');
    insert into public.payments (receipt_no, invoice_id, branch_code, currency, amount, method, reference, customer_name, customer_phone, received_by_name, bank_account)
    values (v_no, p_invoice_id, v_branch, v_cur, v_amt, p_method, nullif(trim(p_reference), ''),
            coalesce(i.customer_name, p_customer_name), coalesce(i.customer_phone, p_customer_phone), p_user_name, v_acct)
    returning id into v_id;
    if v_acct is not null and m.branch_code <> v_branch then
        -- into a Main Office bank: the branch is credited, Main Office's bank goes up
        perform public.post_journal(current_date, v_branch, v_cur, 'payment', v_id,
            v_no || coalesce(' for ' || i.invoice_no, ' on account') || ' · ' || m.name, p_user_name,
            jsonb_build_array(jsonb_build_object('account', public.interoffice_account(v_branch), 'debit', v_amt),
                              jsonb_build_object('account', '1100', 'credit', v_amt)));
        perform public.post_journal(current_date, m.branch_code, v_cur, 'payment', v_id,
            v_no || coalesce(' for ' || i.invoice_no, ' on account') || ' (' || v_branch || ')', p_user_name,
            jsonb_build_array(jsonb_build_object('account', v_acct, 'debit', v_amt),
                              jsonb_build_object('account', public.interoffice_account(m.branch_code), 'credit', v_amt)));
    else
        perform public.post_journal(current_date, v_branch, v_cur, 'payment', v_id,
            v_no || coalesce(' for ' || i.invoice_no, ' on account') || coalesce(' · ' || m.name, ''), p_user_name,
            jsonb_build_array(
                jsonb_build_object('account', coalesce(v_acct, public.cash_account(p_method)), 'debit', v_amt),
                jsonb_build_object('account', '1100', 'credit', v_amt)));
    end if;
    if p_invoice_id is not null then
        update public.invoices set paid = paid + v_amt,
            status = case when paid + v_amt >= total then 'paid' else 'partial' end
        where id = p_invoice_id;
    end if;
    return jsonb_build_object('id', v_id, 'receipt_no', v_no, 'amount', v_amt, 'currency', v_cur, 'bank_account', v_acct);
end;
$$;
revoke all on function public.payment_record(bigint, numeric, text, text, text, text, text, text, text, text) from public, anon, authenticated;

-- ---------- invoices paid now: the bank goes with the payment ----------
drop function if exists public.invoice_create(text, uuid, text, text, text, text, jsonb, numeric, text, integer, text, text);
create or replace function public.invoice_create(p_branch text, p_booking_id uuid, p_awb text, p_customer_name text, p_customer_phone text, p_currency text,
    p_lines jsonb, p_tax_rate numeric, p_pay_method text, p_due_days integer, p_notes text, p_user_name text, p_pay_account text default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
    v_lines jsonb := '[]'; v_sub numeric := 0; v_tax numeric; v_total numeric; v_no text; v_id bigint; v_terms text; v_pay jsonb;
    l jsonb; v_kind text; v_qty numeric; v_rate numeric; v_amt numeric; v_pid bigint; p public.products%rowtype;
    v_income jsonb := '{}'; v_cogs numeric := 0; v_cost numeric; v_jl jsonb; k text;
begin
    for l in select * from jsonb_array_elements(coalesce(p_lines, '[]')) loop
        v_kind := coalesce(nullif(l->>'kind', ''), 'freight');
        if v_kind not in ('freight', 'package', 'charge', 'material') then raise exception 'Unknown line type %.', v_kind; end if;
        v_qty := coalesce((l->>'qty')::numeric, 1);
        v_rate := round(coalesce((l->>'rate')::numeric, 0), 3);
        v_amt := round(v_qty * v_rate, 3);
        if v_qty <= 0 or v_amt < 0 then raise exception 'Line quantities and prices must be positive.'; end if;
        if v_amt = 0 then continue; end if;
        v_pid := nullif(l->>'product_id', '')::bigint;
        if v_kind = 'material' then
            select * into p from public.products where id = v_pid and active;
            if not found then raise exception 'Choose a packing material from the list.'; end if;
        end if;
        v_lines := v_lines || jsonb_build_object('kind', v_kind, 'description', coalesce(nullif(trim(l->>'description'), ''), case when v_kind = 'material' then p.name else 'Charge' end),
                                                 'qty', v_qty, 'rate', v_rate, 'amount', v_amt, 'product_id', v_pid);
        k := case v_kind when 'charge' then '4030' when 'material' then '4020' else '4000' end;
        v_income := jsonb_set(v_income, array[k], to_jsonb(coalesce((v_income->>k)::numeric, 0) + v_amt));
        v_sub := v_sub + v_amt;
    end loop;
    if v_sub <= 0 then raise exception 'The invoice total must be above zero.'; end if;
    v_tax := round(v_sub * coalesce(p_tax_rate, 0) / 100, 3);
    v_total := v_sub + v_tax;
    v_terms := case when p_pay_method in ('credit', 'pay_on_delivery') then p_pay_method else 'cash' end;
    v_no := public.next_doc_no(p_branch, 'INV');
    insert into public.invoices (invoice_no, branch_code, booking_id, awb, customer_name, customer_phone, currency, lines,
                                 subtotal, tax_rate, tax, total, terms, due_date, notes, created_by_name)
    values (v_no, p_branch, p_booking_id, nullif(upper(trim(p_awb)), ''), nullif(trim(p_customer_name), ''), nullif(trim(p_customer_phone), ''),
            upper(p_currency), v_lines, v_sub, coalesce(p_tax_rate, 0), v_tax, v_total, v_terms,
            case when v_terms = 'credit' then current_date + coalesce(p_due_days, 30) end, nullif(trim(p_notes), ''), p_user_name)
    returning id into v_id;
    v_jl := jsonb_build_array(jsonb_build_object('account', '1100', 'debit', v_total), jsonb_build_object('account', '2100', 'credit', v_tax));
    for k in select jsonb_object_keys(v_income) loop
        v_jl := v_jl || jsonb_build_object('account', k, 'credit', (v_income->>k)::numeric);
    end loop;
    perform public.post_journal(current_date, p_branch, p_currency, 'invoice', v_id, v_no || coalesce(' · ' || nullif(upper(trim(p_awb)), ''), ''), p_user_name, v_jl);
    for l in select * from jsonb_array_elements(v_lines) loop
        if l->>'kind' = 'material' and exists (select 1 from public.products where id = (l->>'product_id')::bigint and track_stock) then
            v_cost := public.stock_apply(p_branch, (l->>'product_id')::bigint, -(l->>'qty')::numeric, null, 'sale', 'invoice', v_id, v_no, p_user_name);
            v_cogs := v_cogs + round((l->>'qty')::numeric * v_cost, 3);
        end if;
    end loop;
    if v_cogs > 0 then
        perform public.post_journal(current_date, p_branch, p_currency, 'invoice', v_id, v_no || ' cost of materials', p_user_name,
            jsonb_build_array(jsonb_build_object('account', '5050', 'debit', v_cogs), jsonb_build_object('account', '1200', 'credit', v_cogs)));
    end if;
    if p_pay_method in ('cash', 'card', 'bank') then
        v_pay := public.payment_record(p_invoice_id => v_id, p_amount => v_total, p_method => p_pay_method, p_reference => null,
                                       p_user_name => p_user_name, p_account => p_pay_account);
    end if;
    return jsonb_build_object('id', v_id, 'invoice_no', v_no, 'total', v_total, 'currency', upper(p_currency), 'payment', v_pay);
end;
$function$;
revoke all on function public.invoice_create(text, uuid, text, text, text, text, jsonb, numeric, text, integer, text, text, text) from public, anon, authenticated;
