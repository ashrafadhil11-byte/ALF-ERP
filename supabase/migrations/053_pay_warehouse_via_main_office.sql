-- 053: a branch pays what it owes the central warehouse by sending cash to Main Office packing materials cash.
--
-- * warehouse_owed(warehouse, branch): supplies sent (stock requests) + amount-owed corrections - settlements.
-- * internal_owed_set: the super admin sets what a branch really owes the warehouse (e.g. invoices from before the
--   ERP). The difference is booked on both sides against Owner's equity:
--       branch     Dr 3000 / Cr 2050 Due to central warehouse
--       warehouse  Dr 1150 Due from branches / Cr 3000           (the other way round when it goes down)
-- * money_transfer(..., p_for_warehouse): a branch sends cash to Main Office packing materials cash (1001) "for the
--   warehouse". Not more than it owes (less what is already on the way). Sent and cancelled like any transfer.
-- * transfer_receive: when Main Office confirms such a transfer, the branch's debt moves from the warehouse to
--   Main Office, which now holds that money for the warehouse (it pays the warehouse's suppliers from it):
--       branch     Dr 2050 / Cr 2060 Due to main office          (with the transfer itself: Dr 2050 / Cr cash)
--       warehouse  Dr 2060 / Cr 1150
--   and a settlement row (method 'transfer', reference = the transfer no.).
-- * Packing materials drawer: a branch shows it only while the setting is on or the drawer still holds money
--   (a cancelled transfer no longer leaves an empty drawer behind).

-- ---------- settlements: corrections and transfers ----------
alter table public.internal_settlements add column if not exists kind text not null default 'settle';
alter table public.internal_settlements drop constraint if exists internal_settlements_kind_check;
alter table public.internal_settlements add constraint internal_settlements_kind_check check (kind in ('settle', 'owed_set'));
alter table public.internal_settlements drop constraint if exists internal_settlements_method_check;
alter table public.internal_settlements add constraint internal_settlements_method_check check (method in ('cash', 'card', 'bank', 'transfer', 'adjust'));
alter table public.internal_settlements drop constraint if exists internal_settlements_amount_check;
-- a correction may lower the debt (negative); a settlement is always above zero
alter table public.internal_settlements add constraint internal_settlements_amount_check check (amount <> 0 and (kind = 'owed_set' or amount > 0));
alter table public.internal_settlements add column if not exists transfer_id bigint references public.cash_transfers (id);

alter table public.cash_transfers add column if not exists for_warehouse text references public.branches (branch_code);

-- ---------- what a branch owes the warehouse ----------
create or replace function public.warehouse_owed(p_warehouse text, p_branch text)
returns numeric language sql stable set search_path = public as $$
    select round(
        coalesce((select sum(total) from public.stock_requests where warehouse = p_warehouse and branch_code = p_branch and status in ('dispatched', 'received')), 0)
      + coalesce((select sum(amount) from public.internal_settlements where warehouse = p_warehouse and branch_code = p_branch and kind = 'owed_set'), 0)
      - coalesce((select sum(amount) from public.internal_settlements where warehouse = p_warehouse and branch_code = p_branch and kind = 'settle'), 0), 3)
$$;
revoke all on function public.warehouse_owed(text, text) from public, anon, authenticated;

-- the branch's central warehouse (the one it owes, or the only one there is)
create or replace function public.branch_warehouse(p_branch text)
returns text language sql stable set search_path = public as $$
    select coalesce(
        (select warehouse from public.stock_requests where branch_code = p_branch and status in ('dispatched', 'received') order by requested_at desc limit 1),
        (select warehouse from public.internal_settlements where branch_code = p_branch order by settled_at desc limit 1),
        (select branch_code from public.branches where branch_type = 'warehouse' order by branch_code limit 1))
$$;
revoke all on function public.branch_warehouse(text) from public, anon, authenticated;

-- ---------- Settle (head office, paid straight to the warehouse): reads the same amount owed ----------
create or replace function public.internal_settle(p_warehouse text, p_branch text, p_amount numeric, p_method text, p_reference text, p_user_name text)
returns jsonb
language plpgsql set search_path = public as $$
declare v_cur text; v_owed numeric; v_amt numeric := round(p_amount, 3); v_id bigint;
begin
    if p_method not in ('cash', 'card', 'bank') then raise exception 'Choose how it was paid.'; end if;
    select currency into v_cur from public.branches where branch_code = p_warehouse;
    v_cur := coalesce(v_cur, 'OMR');
    v_owed := public.warehouse_owed(p_warehouse, p_branch);
    if v_amt is null or v_amt <= 0 then raise exception 'Enter an amount above zero.'; end if;
    if v_amt > v_owed then raise exception '% owes the warehouse only % %.', p_branch, v_cur, v_owed; end if;
    insert into public.internal_settlements (warehouse, branch_code, currency, amount, method, reference, created_by_name)
    values (p_warehouse, p_branch, v_cur, v_amt, p_method, nullif(trim(p_reference), ''), p_user_name) returning id into v_id;
    perform public.post_journal(current_date, p_warehouse, v_cur, 'internal', v_id, 'Settlement from ' || p_branch, p_user_name,
        jsonb_build_array(jsonb_build_object('account', public.cash_account(p_method), 'debit', v_amt), jsonb_build_object('account', '1150', 'credit', v_amt)));
    perform public.post_journal(current_date, p_branch, v_cur, 'internal', v_id, 'Settlement to ' || p_warehouse, p_user_name,
        jsonb_build_array(jsonb_build_object('account', '2050', 'debit', v_amt), jsonb_build_object('account', public.cash_account(p_method), 'credit', v_amt)));
    return jsonb_build_object('id', v_id, 'remaining', v_owed - v_amt);
end;
$$;
revoke all on function public.internal_settle(text, text, numeric, text, text, text) from public, anon, authenticated;

-- ---------- the super admin sets what a branch really owes the warehouse ----------
create or replace function public.internal_owed_set(p_warehouse text, p_branch text, p_owed numeric, p_notes text, p_user_name text)
returns jsonb
language plpgsql set search_path = public as $$
declare v_cur text; v_was numeric; v_new numeric := round(p_owed, 3); v_diff numeric; v_id bigint; v_memo text;
begin
    if not exists (select 1 from public.branches where branch_code = p_warehouse and branch_type = 'warehouse') then raise exception 'Choose the central warehouse.'; end if;
    if not exists (select 1 from public.branches where branch_code = p_branch) or p_branch = p_warehouse then raise exception 'Choose the branch.'; end if;
    if v_new is null or v_new < 0 then raise exception 'Enter what the branch owes (0 or more).'; end if;
    perform pg_advisory_xact_lock(hashtext('warehouse_owed:' || p_warehouse || ':' || p_branch));
    v_cur := coalesce((select currency from public.branches where branch_code = p_warehouse), 'OMR');
    v_was := public.warehouse_owed(p_warehouse, p_branch);
    v_diff := v_new - v_was;
    if v_diff = 0 then raise exception '% already owes % %.', p_branch, v_cur, v_new; end if;
    insert into public.internal_settlements (warehouse, branch_code, currency, amount, method, reference, created_by_name, kind)
    values (p_warehouse, p_branch, v_cur, v_diff, 'adjust', nullif(trim(p_notes), ''), p_user_name, 'owed_set') returning id into v_id;
    v_memo := 'Owed to ' || p_warehouse || ' set to ' || v_new || ' (was ' || v_was || ')' || coalesce(' · ' || nullif(trim(p_notes), ''), '');
    perform public.post_journal(current_date, p_branch, v_cur, 'internal', v_id, v_memo, p_user_name,
        case when v_diff > 0
            then jsonb_build_array(jsonb_build_object('account', '3000', 'debit', v_diff), jsonb_build_object('account', '2050', 'credit', v_diff))
            else jsonb_build_array(jsonb_build_object('account', '2050', 'debit', -v_diff), jsonb_build_object('account', '3000', 'credit', -v_diff)) end);
    perform public.post_journal(current_date, p_warehouse, v_cur, 'internal', v_id,
        p_branch || ' owes set to ' || v_new || ' (was ' || v_was || ')' || coalesce(' · ' || nullif(trim(p_notes), ''), ''), p_user_name,
        case when v_diff > 0
            then jsonb_build_array(jsonb_build_object('account', '1150', 'debit', v_diff), jsonb_build_object('account', '3000', 'credit', v_diff))
            else jsonb_build_array(jsonb_build_object('account', '3000', 'debit', -v_diff), jsonb_build_object('account', '1150', 'credit', -v_diff)) end);
    return jsonb_build_object('id', v_id, 'was', v_was, 'owed', v_new, 'difference', v_diff);
end;
$$;
revoke all on function public.internal_owed_set(text, text, numeric, text, text) from public, anon, authenticated;

-- ---------- money_transfer: may be "for the warehouse" ----------
drop function if exists public.money_transfer(text, text, text, text, numeric, text, text, date, text);
create or replace function public.money_transfer(p_from_branch text, p_from_account text, p_to_branch text, p_to_account text, p_amount numeric,
    p_reference text, p_notes text, p_date date, p_user_name text, p_for_warehouse text default null)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_amt numeric := round(p_amount, 3); v_cur text; v_no text; v_id bigint; v_date date := coalesce(p_date, current_date);
        v_mo text := public.main_office_code(); v_pending boolean; v_wh text := nullif(trim(upper(p_for_warehouse)), ''); v_left numeric;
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
    if v_wh is not null then
        if p_to_branch <> v_mo or p_from_branch = v_mo or p_to_account <> '1001' then
            raise exception 'Money for the warehouse goes from a branch to Main Office packing materials cash.'; end if;
        perform pg_advisory_xact_lock(hashtext('warehouse_owed:' || v_wh || ':' || p_from_branch));
        v_left := public.warehouse_owed(v_wh, p_from_branch)
                - coalesce((select sum(amount) from public.cash_transfers where from_branch = p_from_branch and for_warehouse = v_wh and status = 'sent'), 0);
        if v_amt > v_left then raise exception '% owes the warehouse % % (after what is already on the way).', p_from_branch, v_cur, greatest(v_left, 0); end if;
    end if;
    v_pending := p_from_branch <> p_to_branch and p_to_account in ('1000', '1001');
    v_no := public.next_doc_no(p_from_branch, 'TRF');
    insert into public.cash_transfers (transfer_no, from_branch, from_account, to_branch, to_account, currency, amount, status, transfer_date,
        reference, notes, sent_by_name, received_amount, received_at, received_by_name, for_warehouse)
    values (v_no, p_from_branch, p_from_account, p_to_branch, p_to_account, v_cur, v_amt, case when v_pending then 'sent' else 'received' end, v_date,
        nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), p_user_name,
        case when v_pending then null else v_amt end, case when v_pending then null else now() end, case when v_pending then null else p_user_name end, v_wh)
    returning id into v_id;
    if p_from_branch = p_to_branch then
        perform public.post_journal(v_date, p_from_branch, v_cur, 'transfer', v_id, v_no, p_user_name, jsonb_build_array(
            jsonb_build_object('account', p_to_account, 'debit', v_amt), jsonb_build_object('account', p_from_account, 'credit', v_amt)));
    elsif v_pending then
        perform public.post_journal(v_date, p_from_branch, v_cur, 'transfer', v_id, v_no || ' sent to ' || p_to_branch || coalesce(' for ' || v_wh, ''), p_user_name, jsonb_build_array(
            jsonb_build_object('account', '1050', 'debit', v_amt), jsonb_build_object('account', p_from_account, 'credit', v_amt)));
    else
        perform public.post_journal(v_date, p_from_branch, v_cur, 'transfer', v_id, v_no || ' to ' || p_to_branch, p_user_name, jsonb_build_array(
            jsonb_build_object('account', public.interoffice_account(p_from_branch), 'debit', v_amt), jsonb_build_object('account', p_from_account, 'credit', v_amt)));
        perform public.post_journal(v_date, p_to_branch, v_cur, 'transfer', v_id, v_no || ' from ' || p_from_branch, p_user_name, jsonb_build_array(
            jsonb_build_object('account', p_to_account, 'debit', v_amt), jsonb_build_object('account', public.interoffice_account(p_to_branch), 'credit', v_amt)));
    end if;
    return jsonb_build_object('id', v_id, 'transfer_no', v_no, 'status', case when v_pending then 'sent' else 'received' end, 'amount', v_amt, 'for_warehouse', v_wh);
end $$;
revoke all on function public.money_transfer(text, text, text, text, numeric, text, text, date, text, text) from public, anon, authenticated;

-- ---------- transfer_receive: a transfer for the warehouse settles the branch's debt ----------
create or replace function public.transfer_receive(p_id bigint, p_received numeric, p_notes text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare t public.cash_transfers%rowtype; v_got numeric := round(p_received, 3); v_diff numeric; v_lines jsonb; v_set bigint;
begin
    select * into t from public.cash_transfers where id = p_id for update;
    if not found then raise exception 'Transfer not found.'; end if;
    if t.status <> 'sent' then raise exception '% is already %.', t.transfer_no, t.status; end if;
    if v_got is null or v_got < 0 then raise exception 'Enter the amount you received.'; end if;
    v_diff := v_got - t.amount;
    perform public.post_journal(current_date, t.from_branch, t.currency, 'transfer', t.id, t.transfer_no || ' received by ' || t.to_branch, p_user_name, jsonb_build_array(
        jsonb_build_object('account', public.interoffice_account(t.from_branch), 'debit', t.amount), jsonb_build_object('account', '1050', 'credit', t.amount)));
    v_lines := jsonb_build_array(jsonb_build_object('account', public.interoffice_account(t.to_branch), 'credit', t.amount));
    if v_got > 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', t.to_account, 'debit', v_got)); end if;
    if v_diff < 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', '3900', 'debit', -v_diff)); end if;
    if v_diff > 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('account', '3900', 'credit', v_diff)); end if;
    perform public.post_journal(current_date, t.to_branch, t.currency, 'transfer', t.id,
        t.transfer_no || ' from ' || t.from_branch || case when v_diff < 0 then ' (short ' || -v_diff || ')' when v_diff > 0 then ' (over ' || v_diff || ')' else '' end,
        p_user_name, v_lines);
    -- for the warehouse: the branch paid what it owes the warehouse; Main Office holds it for the warehouse
    if t.for_warehouse is not null then
        insert into public.internal_settlements (warehouse, branch_code, currency, amount, method, reference, created_by_name, kind, transfer_id)
        values (t.for_warehouse, t.from_branch, t.currency, t.amount, 'transfer', t.transfer_no, p_user_name, 'settle', t.id) returning id into v_set;
        perform public.post_journal(current_date, t.from_branch, t.currency, 'internal', v_set, t.transfer_no || ': paid to ' || t.for_warehouse || ' through Main Office', p_user_name, jsonb_build_array(
            jsonb_build_object('account', '2050', 'debit', t.amount), jsonb_build_object('account', public.interoffice_account(t.from_branch), 'credit', t.amount)));
        perform public.post_journal(current_date, t.for_warehouse, t.currency, 'internal', v_set, t.transfer_no || ': ' || t.from_branch || ' paid, held by Main Office', p_user_name, jsonb_build_array(
            jsonb_build_object('account', public.interoffice_account(t.for_warehouse), 'debit', t.amount), jsonb_build_object('account', '1150', 'credit', t.amount)));
    end if;
    update public.cash_transfers set status = 'received', received_amount = v_got, received_at = now(), received_by_name = p_user_name,
        receive_notes = nullif(trim(p_notes), '') where id = t.id;
    return jsonb_build_object('id', t.id, 'transfer_no', t.transfer_no, 'difference', v_diff, 'for_warehouse', t.for_warehouse);
end $$;
revoke all on function public.transfer_receive(bigint, numeric, text, text) from public, anon, authenticated;

-- ---------- the packing materials drawer: only while switched on, or while it still holds money ----------
create or replace function public.is_money_account(p_branch text, p_code text)
returns boolean language sql stable set search_path to 'public' as $$
    select p_code in ('1000', '1020')
        or (p_code = '1001' and (exists (select 1 from public.branches b where b.branch_code = p_branch and b.materials_drawer)
            or coalesce((select sum(l.debit - l.credit) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
                         where e.branch_code = p_branch and l.account_code = '1001'), 0) <> 0))
        or exists (select 1 from public.money_accounts where branch_code = p_branch and account_code = p_code and active)
$$;

create or replace function public.money_balances(p_branch text)
returns table(account_code text, name text, kind text, bank_name text, account_no text, currency text, balance numeric)
language sql stable set search_path to 'public' as $function$
    with mine as (
        select '1000'::text as account_code, 'Cash'::text as name, 'cash'::text as kind, null::text as bank_name, null::text as account_no
        union all
        select '1001', 'Packing materials cash', 'cash', null, null
        where public.is_money_account(p_branch, '1001')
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
$function$;
