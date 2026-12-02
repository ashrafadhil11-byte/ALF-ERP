-- 041: cash closing keeps the note / coin count ({ "20": 3, "0.5": 4 }) next to the counted total.
alter table public.cash_closings add column if not exists denominations jsonb;

drop function if exists public.cash_close(text, text, date, numeric, text, text);
create or replace function public.cash_close(p_branch text, p_currency text, p_date date, p_counted numeric, p_notes text, p_user_name text,
                                             p_denominations jsonb default null)
returns jsonb
language plpgsql set search_path = public as $$
declare d jsonb; v_id bigint; v_diff numeric;
begin
    if p_counted is null or p_counted < 0 then raise exception 'Enter the cash you counted.'; end if;
    if p_date > current_date then raise exception 'You cannot close a future day.'; end if;
    d := public.cash_day(p_branch, p_currency, p_date);
    insert into public.cash_closings (branch_code, currency, close_date, opening, cash_in, cash_out, expected, counted, notes, closed_by_name, denominations)
    values (p_branch, upper(p_currency), p_date, (d->>'opening')::numeric, (d->>'cash_in')::numeric, (d->>'cash_out')::numeric,
            (d->>'expected')::numeric, round(p_counted, 3), nullif(trim(p_notes), ''), p_user_name,
            case when jsonb_typeof(p_denominations) = 'object' then p_denominations end)
    returning id, difference into v_id, v_diff;
    if v_diff <> 0 then   -- book the over / short so the cash account matches the drawer
        perform public.post_journal(p_date, p_branch, p_currency, 'closing', v_id, 'Cash ' || case when v_diff > 0 then 'over' else 'short' end || ' ' || p_date, p_user_name,
            case when v_diff > 0
                 then jsonb_build_array(jsonb_build_object('account', '1000', 'debit', v_diff), jsonb_build_object('account', '3900', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '3900', 'debit', -v_diff), jsonb_build_object('account', '1000', 'credit', -v_diff)) end);
    end if;
    return jsonb_build_object('id', v_id, 'difference', v_diff);
exception when unique_violation then
    raise exception '% % is already closed for %.', p_branch, upper(p_currency), p_date;
end;
$$;
revoke all on function public.cash_close(text, text, date, numeric, text, text, jsonb) from public, anon, authenticated;
