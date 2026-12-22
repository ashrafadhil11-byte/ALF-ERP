-- 063: Main Office reserve fund. Money kept apart from Main Office cash, seen only on the Main Office page.
-- Account 1030 is not a money account (not in money_balances, pay-from lists, branch screens or Cash closing);
-- money goes in from / out to Main Office cash or a bank only through reserve_move.
insert into public.accounts (code, name, type, is_system, active)
values ('1030', 'Reserve fund', 'asset', true, true)
on conflict (code) do nothing;

create or replace function public.reserve_balance(p_branch text)
returns numeric language sql stable set search_path to 'public' as $$
    select coalesce(sum(l.debit - l.credit), 0) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
     where e.branch_code = p_branch and l.account_code = '1030';
$$;

create or replace function public.reserve_move(p_branch text, p_dir text, p_account text, p_amount numeric, p_notes text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_amt numeric := round(p_amount, 3); v_bal numeric; v_id bigint;
begin
    if p_branch is distinct from public.main_office_code() then raise exception 'Only Main Office has a reserve fund.'; end if;
    if p_dir not in ('in', 'out') then raise exception 'Choose move in or move out.'; end if;
    if v_amt is null or v_amt <= 0 then raise exception 'Enter an amount above zero.'; end if;
    if p_account = '1030' or not public.is_money_account(p_branch, p_account) then raise exception 'Choose Main Office cash or a bank.'; end if;
    perform pg_advisory_xact_lock(hashtext('reserve:' || p_branch));
    v_bal := public.reserve_balance(p_branch);
    if p_dir = 'out' and v_amt > v_bal then raise exception 'The reserve fund has only % %.', public.branch_currency(p_branch), v_bal; end if;
    v_id := public.post_journal(current_date, p_branch, public.branch_currency(p_branch), 'transfer', null,
        case when p_dir = 'in' then 'Into reserve fund' else 'Out of reserve fund' end || coalesce(' · ' || nullif(trim(p_notes), ''), ''), p_user_name,
        case when p_dir = 'in'
             then jsonb_build_array(jsonb_build_object('account', '1030', 'debit', v_amt), jsonb_build_object('account', p_account, 'credit', v_amt))
             else jsonb_build_array(jsonb_build_object('account', p_account, 'debit', v_amt), jsonb_build_object('account', '1030', 'credit', v_amt)) end);
    return jsonb_build_object('entry_id', v_id, 'balance', public.reserve_balance(p_branch));
end $$;

revoke all on function public.reserve_move(text, text, text, numeric, text, text) from public, anon, authenticated;
revoke all on function public.reserve_balance(text) from public, anon, authenticated;
