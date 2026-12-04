-- 051: set the real balance of a cash drawer or bank account (super admin only, checked in the API).
--
-- The ERP only knows money that went through it. To start from the real amount (e.g. the bank statement, or the cash
-- counted in Main Office), the super admin enters what is really there now; one entry dated today moves the account
-- from the ERP balance to that amount, with the difference against Owner's equity (3000). Nothing is deleted: the
-- entry shows on the account's statement and on today's daybook as "Balance set". Who did it is in the activity log.

alter table public.journal_entries drop constraint if exists journal_entries_source_check;
alter table public.journal_entries add constraint journal_entries_source_check check (source = any (array[
    'invoice', 'payment', 'expense', 'manual', 'closing', 'void', 'purchase', 'supplier_payment', 'stock', 'cost',
    'internal', 'transfer', 'loyalty', 'roundoff', 'opening']));

create or replace function public.balance_set(p_branch text, p_account text, p_amount numeric, p_notes text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare v_now numeric; v_new numeric := round(p_amount, 3); v_diff numeric; v_cur text := public.branch_currency(p_branch); v_id bigint;
begin
    if v_new is null then raise exception 'Enter the real balance.'; end if;
    if not public.is_money_account(p_branch, p_account) then raise exception 'Choose a cash drawer or bank account.'; end if;
    if v_new < 0 and p_account in ('1000', '1001') then raise exception 'Cash cannot be below zero.'; end if;
    -- one at a time per account, so two people cannot both apply a difference
    perform pg_advisory_xact_lock(hashtext('balance_set|' || p_branch || '|' || p_account));
    select coalesce(sum(l.debit - l.credit), 0) into v_now
    from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where e.branch_code = p_branch and l.account_code = p_account;
    v_diff := round(v_new - v_now, 3);
    if v_diff <> 0 then
        v_id := public.post_journal(current_date, p_branch, v_cur, 'opening', null,
            'Balance set to ' || to_char(v_new, 'FM999999990.000') || ' (was ' || to_char(v_now, 'FM999999990.000') || ')'
                || coalesce(' · ' || nullif(trim(p_notes), ''), ''), p_user_name,
            case when v_diff > 0
                 then jsonb_build_array(jsonb_build_object('account', p_account, 'debit', v_diff), jsonb_build_object('account', '3000', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '3000', 'debit', -v_diff), jsonb_build_object('account', p_account, 'credit', -v_diff)) end);
    end if;
    return jsonb_build_object('account_code', p_account, 'was', v_now, 'balance', v_new, 'difference', v_diff, 'entry_id', v_id);
end $function$;
revoke all on function public.balance_set(text, text, numeric, text, text) from public, anon, authenticated;
