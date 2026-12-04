-- 045: bank charges on card payments, and a separate cash drawer for packing materials.
--
-- Card charges
-- * money_accounts.card_fee_pct: what the bank keeps from each card payment on that machine (e.g. 1.5 %).
-- * Every card payment books the charge at once (trigger): the customer is credited in full, the bank gets
--   the amount less the charge, and the charge is an expense (5700 Bank & card charges) of the branch that took it.
--       own bank:          Dr 5700 / Cr bank
--       Main Office bank:  branch books Dr 5700 / Cr 2060 Due to main office · Main Office books Dr 1160 / Cr bank
-- * payment_card_fee(id, pct) changes the % on one payment (books only the difference).
-- * The charge is posted under the payment (source 'payment'), so voiding the payment reverses it too.
--
-- Packing materials cash
-- * 1001 Cash — packing materials: a second drawer, only where the branch keeps one (branches.materials_drawer,
--   switched on per branch in Branches; Main Office starts with it on, every other branch off).
-- * In such a branch a cash receipt moves the packing-material part of its invoice (material lines, with their tax) from 1000 to 1001.
--   A counter sale of materials goes wholly to 1001; a freight invoice with boxes splits by amount.
-- * Cash closing is per drawer (cash_closings.drawer: cash | materials); cash_day / cash_close take the drawer.
-- * 1001 is a money account like Cash: transfers to and from Main Office, paying expenses and bills.

-- ---------- accounts ----------
insert into public.accounts (code, name, type, is_system, active) values
    ('1001', 'Cash — packing materials', 'asset', true, true),
    ('5700', 'Bank & card charges', 'expense', true, true)
on conflict (code) do nothing;

-- ---------- which branches keep packing materials cash apart ----------
alter table public.branches add column if not exists materials_drawer boolean not null default false;
update public.branches set materials_drawer = true where branch_type = 'main_office' and not materials_drawer;

-- ---------- card charges ----------
alter table public.money_accounts add column if not exists card_fee_pct numeric(6,3) not null default 0;
alter table public.money_accounts drop constraint if exists money_accounts_card_fee_pct_check;
alter table public.money_accounts add constraint money_accounts_card_fee_pct_check check (card_fee_pct >= 0 and card_fee_pct <= 20);
alter table public.payments add column if not exists card_fee numeric(14,3) not null default 0;
alter table public.payments add column if not exists card_fee_pct numeric(6,3);

-- books the bank's charge on one card payment; p_pct null = the machine's default. Only the change is posted.
create or replace function public.payment_card_fee(p_payment_id bigint, p_pct numeric, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare p public.payments%rowtype; m public.money_accounts%rowtype; v_pct numeric; v_fee numeric; v_delta numeric;
        v_bank text; v_owner text; v_memo text;
        dr text; cr text; amt numeric;
begin
    select * into p from public.payments where id = p_payment_id for update;
    if not found then raise exception 'Payment not found.'; end if;
    if p.method <> 'card' then raise exception '% was not paid by card.', p.receipt_no; end if;
    if p.void then raise exception '% is void.', p.receipt_no; end if;
    v_bank := coalesce(p.bank_account, '1010');
    select * into m from public.money_accounts where account_code = p.bank_account;
    v_owner := coalesce(m.branch_code, p.branch_code);
    v_pct := round(coalesce(p_pct, m.card_fee_pct, 0), 3);
    if v_pct < 0 or v_pct > 20 then raise exception 'The bank charge must be between 0 and 20 %%.'; end if;
    v_fee := round(p.amount * v_pct / 100, 3);
    v_delta := v_fee - p.card_fee;
    if v_delta <> 0 then
        amt := abs(v_delta);
        v_memo := p.receipt_no || ' bank charge ' || v_pct || '%' || coalesce(' · ' || m.name, '');
        if v_owner = p.branch_code then
            dr := case when v_delta > 0 then '5700' else v_bank end; cr := case when v_delta > 0 then v_bank else '5700' end;
            perform public.post_journal(current_date, p.branch_code, p.currency, 'payment', p.id, v_memo, p_user_name,
                jsonb_build_array(jsonb_build_object('account', dr, 'debit', amt), jsonb_build_object('account', cr, 'credit', amt)));
        else
            -- the branch carries the charge; Main Office's bank got that much less
            dr := case when v_delta > 0 then '5700' else public.interoffice_account(p.branch_code) end;
            cr := case when v_delta > 0 then public.interoffice_account(p.branch_code) else '5700' end;
            perform public.post_journal(current_date, p.branch_code, p.currency, 'payment', p.id, v_memo, p_user_name,
                jsonb_build_array(jsonb_build_object('account', dr, 'debit', amt), jsonb_build_object('account', cr, 'credit', amt)));
            dr := case when v_delta > 0 then public.interoffice_account(v_owner) else v_bank end;
            cr := case when v_delta > 0 then v_bank else public.interoffice_account(v_owner) end;
            perform public.post_journal(current_date, v_owner, p.currency, 'payment', p.id, v_memo || ' (' || p.branch_code || ')', p_user_name,
                jsonb_build_array(jsonb_build_object('account', dr, 'debit', amt), jsonb_build_object('account', cr, 'credit', amt)));
        end if;
    end if;
    update public.payments set card_fee = v_fee, card_fee_pct = v_pct where id = p.id;
    return jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'card_fee', v_fee, 'card_fee_pct', v_pct, 'net', p.amount - v_fee);
end $$;
revoke all on function public.payment_card_fee(bigint, numeric, text) from public, anon, authenticated;

-- ---------- packing materials share of a cash receipt ----------
create or replace function public.invoice_material_share(p_invoice_id bigint)
returns numeric language sql stable set search_path to 'public' as $$
    select case when i.total > 0 then
        least(1, (select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(i.lines) l where l->>'kind' = 'material')
                 * (1 + coalesce(i.tax_rate, 0) / 100) / i.total)
        else 0 end
    from public.invoices i where i.id = p_invoice_id
$$;
revoke all on function public.invoice_material_share(bigint) from public, anon, authenticated;

-- every new payment: card → the bank's charge; cash → the packing-material part to its own drawer
create or replace function public.payment_after_insert() returns trigger
language plpgsql set search_path to 'public' as $$
declare v_mat numeric;
begin
    if new.method = 'card' then
        perform public.payment_card_fee(new.id, null, new.received_by_name);
    elsif new.method = 'cash' and new.invoice_id is not null
          and exists (select 1 from public.branches b where b.branch_code = new.branch_code and b.materials_drawer) then
        v_mat := round(new.amount * coalesce(public.invoice_material_share(new.invoice_id), 0), 3);
        if v_mat > 0 then
            perform public.post_journal(current_date, new.branch_code, new.currency, 'payment', new.id,
                new.receipt_no || ' packing materials cash', new.received_by_name,
                jsonb_build_array(jsonb_build_object('account', '1001', 'debit', v_mat), jsonb_build_object('account', '1000', 'credit', v_mat)));
        end if;
    end if;
    return null;
end $$;
drop trigger if exists payment_after_insert on public.payments;
create trigger payment_after_insert after insert on public.payments for each row execute function public.payment_after_insert();

-- ---------- money accounts: 1001 is cash too ----------
create or replace function public.is_money_account(p_branch text, p_code text)
returns boolean language sql stable set search_path to 'public' as $$
    select p_code in ('1000', '1020')
        or (p_code = '1001' and (exists (select 1 from public.branches b where b.branch_code = p_branch and b.materials_drawer)
            or exists (select 1 from public.journal_lines l join public.journal_entries e on e.id = l.entry_id where e.branch_code = p_branch and l.account_code = '1001')))
        or exists (select 1 from public.money_accounts where branch_code = p_branch and account_code = p_code and active)
$$;

create or replace function public.money_balances(p_branch text)
returns table(account_code text, name text, kind text, bank_name text, account_no text, currency text, balance numeric)
language sql stable set search_path to 'public' as $$
    with mine as (
        select '1000'::text as account_code, 'Cash'::text as name, 'cash'::text as kind, null::text as bank_name, null::text as account_no
        union all
        select '1001', 'Packing materials cash', 'cash', null, null
        where exists (select 1 from public.branches b where b.branch_code = p_branch and b.materials_drawer)
           or exists (select 1 from public.journal_lines l join public.journal_entries e on e.id = l.entry_id where e.branch_code = p_branch and l.account_code = '1001')
        union all
        select m.account_code, m.name, 'bank', m.bank_name, m.account_no from public.money_accounts m where m.branch_code = p_branch and m.active
        union all
        select '1020', 'Bank (general)', 'bank', null, null
        where exists (select 1 from public.journal_lines l join public.journal_entries e on e.id = l.entry_id where e.branch_code = p_branch and l.account_code = '1020')
    )
    select m.account_code, m.name, m.kind, m.bank_name, m.account_no, public.branch_currency(p_branch),
           coalesce((select sum(l.debit - l.credit) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
                     where e.branch_code = p_branch and l.account_code = m.account_code), 0)
    from mine m order by m.kind desc, m.account_code;
$$;

-- cash sent to the other side's cash (either drawer) is counted on arrival
create or replace function public.money_transfer(p_from_branch text, p_from_account text, p_to_branch text, p_to_account text, p_amount numeric, p_reference text, p_notes text, p_date date, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare v_amt numeric := round(p_amount, 3); v_cur text; v_no text; v_id bigint; v_date date := coalesce(p_date, current_date);
        v_mo text := public.main_office_code(); v_pending boolean;
begin
    if v_amt is null or v_amt <= 0 then raise exception 'Enter an amount above zero.'; end if;
    if v_date > current_date then raise exception 'The date cannot be in the future.'; end if;
    if not public.is_money_account(p_from_branch, p_from_account) then raise exception 'Choose where the money comes from.'; end if;
    if not public.is_money_account(p_to_branch, p_to_account) then raise exception 'Choose where the money goes.'; end if;
    if p_from_branch = p_to_branch and p_from_account = p_to_account then raise exception 'From and to are the same account.'; end if;
    v_cur := public.branch_currency(p_from_branch);
    if public.branch_currency(p_to_branch) <> v_cur then raise exception 'Both sides must use the same currency (%).', v_cur; end if;
    if p_from_branch <> p_to_branch and v_mo is null then raise exception 'Set up the Main Office location first (Branch Network).'; end if;
    if p_from_branch <> p_to_branch and v_mo not in (p_from_branch, p_to_branch) then raise exception 'Money moves between a branch and Main Office, not branch to branch.'; end if;

    v_pending := p_from_branch <> p_to_branch and p_to_account in ('1000', '1001');
    v_no := public.next_doc_no(p_from_branch, 'TRF');
    insert into public.cash_transfers (transfer_no, from_branch, from_account, to_branch, to_account, currency, amount, status, transfer_date,
        reference, notes, sent_by_name, received_amount, received_at, received_by_name)
    values (v_no, p_from_branch, p_from_account, p_to_branch, p_to_account, v_cur, v_amt, case when v_pending then 'sent' else 'received' end, v_date,
        nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), p_user_name,
        case when v_pending then null else v_amt end, case when v_pending then null else now() end, case when v_pending then null else p_user_name end)
    returning id into v_id;

    if p_from_branch = p_to_branch then
        perform public.post_journal(v_date, p_from_branch, v_cur, 'transfer', v_id, v_no, p_user_name, jsonb_build_array(
            jsonb_build_object('account', p_to_account, 'debit', v_amt), jsonb_build_object('account', p_from_account, 'credit', v_amt)));
    elsif v_pending then
        perform public.post_journal(v_date, p_from_branch, v_cur, 'transfer', v_id, v_no || ' sent to ' || p_to_branch, p_user_name, jsonb_build_array(
            jsonb_build_object('account', '1050', 'debit', v_amt), jsonb_build_object('account', p_from_account, 'credit', v_amt)));
    else
        perform public.post_journal(v_date, p_from_branch, v_cur, 'transfer', v_id, v_no || ' to ' || p_to_branch, p_user_name, jsonb_build_array(
            jsonb_build_object('account', public.interoffice_account(p_from_branch), 'debit', v_amt), jsonb_build_object('account', p_from_account, 'credit', v_amt)));
        perform public.post_journal(v_date, p_to_branch, v_cur, 'transfer', v_id, v_no || ' from ' || p_from_branch, p_user_name, jsonb_build_array(
            jsonb_build_object('account', p_to_account, 'debit', v_amt), jsonb_build_object('account', public.interoffice_account(p_to_branch), 'credit', v_amt)));
    end if;
    return jsonb_build_object('id', v_id, 'transfer_no', v_no, 'status', case when v_pending then 'sent' else 'received' end, 'amount', v_amt);
end $function$;

-- ---------- cash closing per drawer ----------
alter table public.cash_closings add column if not exists drawer text not null default 'cash';
alter table public.cash_closings drop constraint if exists cash_closings_drawer_check;
alter table public.cash_closings add constraint cash_closings_drawer_check check (drawer in ('cash', 'materials'));
alter table public.cash_closings drop constraint if exists cash_closings_branch_code_currency_close_date_key;
alter table public.cash_closings drop constraint if exists cash_closings_one_per_drawer;
alter table public.cash_closings add constraint cash_closings_one_per_drawer unique (branch_code, currency, close_date, drawer);

create or replace function public.drawer_account(p_drawer text) returns text
language sql immutable set search_path to 'public' as $$
    select case p_drawer when 'cash' then '1000' when 'materials' then '1001' end
$$;

create or replace function public.cash_day(p_branch text, p_currency text, p_date date, p_drawer text)
returns jsonb language sql stable set search_path to 'public' as $$
    with prev as (
        select counted, close_date from public.cash_closings
        where branch_code = p_branch and currency = upper(p_currency) and drawer = p_drawer and close_date < p_date
        order by close_date desc limit 1
    ), g as (
        -- one line per document and day: a cash receipt whose packing part went to the other drawer counts once, net
        select e.entry_date, e.source, e.source_id, sum(l.debit - l.credit) as net
        from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
        where l.account_code = public.drawer_account(p_drawer) and e.branch_code = p_branch and e.currency = upper(p_currency)
          and e.source <> 'closing'
        group by e.entry_date, e.source, e.source_id
    ), mv as (
        select coalesce(sum(net) filter (where entry_date = p_date and net > 0), 0) as cash_in,
               coalesce(-sum(net) filter (where entry_date = p_date and net < 0), 0) as cash_out,
               coalesce(sum(net) filter (where entry_date < p_date
                        and entry_date > coalesce((select close_date from prev), '1900-01-01')), 0) as since_last
        from g
    )
    select jsonb_build_object(
        'drawer', p_drawer,
        'opening', coalesce((select counted from prev), 0) + mv.since_last,
        'cash_in', mv.cash_in, 'cash_out', mv.cash_out,
        'expected', coalesce((select counted from prev), 0) + mv.since_last + mv.cash_in - mv.cash_out,
        'last_closed', (select close_date from prev))
    from mv;
$$;
revoke all on function public.cash_day(text, text, date, text) from public, anon, authenticated;

-- the old three-argument form is the main cash drawer
create or replace function public.cash_day(p_branch text, p_currency text, p_date date)
returns jsonb language sql stable set search_path to 'public' as $$ select public.cash_day(p_branch, p_currency, p_date, 'cash') $$;

create or replace function public.cash_close(p_branch text, p_currency text, p_date date, p_counted numeric, p_notes text, p_user_name text, p_denominations jsonb, p_drawer text)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare d jsonb; v_id bigint; v_diff numeric; v_acct text := public.drawer_account(p_drawer);
begin
    if v_acct is null then raise exception 'Choose the drawer: cash or packing materials.'; end if;
    if p_counted is null or p_counted < 0 then raise exception 'Enter the cash you counted.'; end if;
    if p_date > current_date then raise exception 'You cannot close a future day.'; end if;
    d := public.cash_day(p_branch, p_currency, p_date, p_drawer);
    insert into public.cash_closings (branch_code, currency, close_date, drawer, opening, cash_in, cash_out, expected, counted, notes, closed_by_name, denominations)
    values (p_branch, upper(p_currency), p_date, p_drawer, (d->>'opening')::numeric, (d->>'cash_in')::numeric, (d->>'cash_out')::numeric,
            (d->>'expected')::numeric, round(p_counted, 3), nullif(trim(p_notes), ''), p_user_name,
            case when jsonb_typeof(p_denominations) = 'object' then p_denominations end)
    returning id, difference into v_id, v_diff;
    if v_diff <> 0 then   -- book the over / short so the drawer's account matches what was counted
        perform public.post_journal(p_date, p_branch, p_currency, 'closing', v_id,
            case when p_drawer = 'materials' then 'Packing materials cash ' else 'Cash ' end || case when v_diff > 0 then 'over' else 'short' end || ' ' || p_date, p_user_name,
            case when v_diff > 0
                 then jsonb_build_array(jsonb_build_object('account', v_acct, 'debit', v_diff), jsonb_build_object('account', '3900', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '3900', 'debit', -v_diff), jsonb_build_object('account', v_acct, 'credit', -v_diff)) end);
    end if;
    return jsonb_build_object('id', v_id, 'difference', v_diff, 'drawer', p_drawer);
exception when unique_violation then
    raise exception '% % % is already closed for %.', p_branch, upper(p_currency), case when p_drawer = 'materials' then 'packing materials cash' else 'cash' end, p_date;
end $function$;
revoke all on function public.cash_close(text, text, date, numeric, text, text, jsonb, text) from public, anon, authenticated;

create or replace function public.cash_close(p_branch text, p_currency text, p_date date, p_counted numeric, p_notes text, p_user_name text, p_denominations jsonb default null)
returns jsonb language sql set search_path to 'public' as $$
    select public.cash_close(p_branch, p_currency, p_date, p_counted, p_notes, p_user_name, p_denominations, 'cash')
$$;

-- ---------- receive_accounts / bank add & edit: the card charge ----------
create or replace function public.receive_accounts(p_branch text)
returns jsonb language sql stable set search_path to 'public' as $$
    select coalesce(jsonb_agg(jsonb_build_object('account_code', m.account_code, 'name', m.name, 'bank_name', m.bank_name, 'pos', m.pos,
                                                 'card_fee_pct', m.card_fee_pct,
                                                 'main_office', m.branch_code = public.main_office_code()) order by m.branch_code <> p_branch, m.name), '[]')
    from public.money_accounts m
    where m.active and (m.branch_code = p_branch or m.branch_code = public.main_office_code())
      and upper(m.currency) = public.branch_currency(p_branch)
$$;

create or replace function public.bank_card_fee_set(p_code text, p_pct numeric)
returns jsonb language plpgsql set search_path to 'public' as $$
begin
    if p_pct is null or p_pct < 0 or p_pct > 20 then raise exception 'The bank charge must be between 0 and 20 %%.'; end if;
    update public.money_accounts set card_fee_pct = round(p_pct, 3) where account_code = p_code;
    if not found then raise exception 'Bank account not found.'; end if;
    return jsonb_build_object('account_code', p_code, 'card_fee_pct', round(p_pct, 3));
end $$;
revoke all on function public.bank_card_fee_set(text, numeric) from public, anon, authenticated;
