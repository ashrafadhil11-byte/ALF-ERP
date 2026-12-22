-- 066: reserve fund opening / set balance (super admin, Main Office page). Money already held in reserve: the reserve
-- moves to the real amount with one 'opening' entry; the difference goes to Owner's equity (3000), like balance_set (051),
-- so Main Office cash and banks do not change. Not a money account, so it never shows in Cash closing.
create or replace function public.reserve_opening(p_branch text, p_amount numeric, p_notes text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_new numeric := round(p_amount, 3); v_now numeric; v_diff numeric; v_id bigint;
begin
    if p_branch is distinct from public.main_office_code() then raise exception 'Only Main Office has a reserve fund.'; end if;
    if v_new is null or v_new < 0 then raise exception 'Enter the amount held in the reserve (zero or more).'; end if;
    perform pg_advisory_xact_lock(hashtext('reserve:' || p_branch));
    v_now := public.reserve_balance(p_branch);
    v_diff := round(v_new - v_now, 3);
    if v_diff <> 0 then
        v_id := public.post_journal(current_date, p_branch, public.branch_currency(p_branch), 'opening', null,
            'Reserve fund set to ' || to_char(v_new, 'FM999999990.000') || ' (was ' || to_char(v_now, 'FM999999990.000') || ')'
                || coalesce(' · ' || nullif(trim(p_notes), ''), ''), p_user_name,
            case when v_diff > 0
                 then jsonb_build_array(jsonb_build_object('account', '1030', 'debit', v_diff), jsonb_build_object('account', '3000', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '3000', 'debit', -v_diff), jsonb_build_object('account', '1030', 'credit', -v_diff)) end);
    end if;
    return jsonb_build_object('account_code', '1030', 'was', v_now, 'balance', v_new, 'difference', v_diff, 'entry_id', v_id);
end $$;
revoke all on function public.reserve_opening(text, numeric, text, text) from public, anon, authenticated;
