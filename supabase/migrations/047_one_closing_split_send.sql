-- 047: one cash closing for the whole drawer, cargo cash and packing materials cash shown apart; and one "send to
-- Main Office" that moves both, each to its own Main Office account.
--
-- cash_close_all: staff count the drawer once. At a branch that keeps packing materials cash apart, the packing part
-- is closed at what the books say (its own closing row, no difference), and the rest of the count is the cargo cash:
-- any over / short lands on the cargo cash drawer (1000) as before. Other branches: a plain cash close.
-- cash_send_split: cargo cash 1000 -> Main Office Cash 1000 and packing materials cash 1001 -> Main Office packing
-- materials cash 1001, two transfers in one go (both or neither). A zero amount is skipped.

create or replace function public.cash_close_all(p_branch text, p_currency text, p_date date, p_counted numeric, p_notes text, p_user_name text, p_denominations jsonb default null)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare v_split boolean; m jsonb; v_mat numeric := 0; v_done numeric; c jsonb;
begin
    if p_counted is null or p_counted < 0 then raise exception 'Enter the cash you counted.'; end if;
    v_split := coalesce((select materials_drawer from public.branches where branch_code = p_branch), false)
               or public.is_money_account(p_branch, '1001');
    if v_split then
        select counted into v_done from public.cash_closings
         where branch_code = p_branch and currency = upper(p_currency) and close_date = p_date and drawer = 'materials';
        if v_done is not null then
            v_mat := v_done;
        else
            m := public.cash_day(p_branch, p_currency, p_date, 'materials');
            v_mat := greatest(least(coalesce((m->>'expected')::numeric, 0), round(p_counted, 3)), 0);
            perform public.cash_close(p_branch, p_currency, p_date, v_mat, 'Closed with the cash drawer', p_user_name, null, 'materials');
        end if;
    end if;
    c := public.cash_close(p_branch, p_currency, p_date, greatest(round(p_counted, 3) - v_mat, 0), p_notes, p_user_name, p_denominations, 'cash');
    return c || jsonb_build_object('materials', v_mat, 'cargo', greatest(round(p_counted, 3) - v_mat, 0), 'counted', round(p_counted, 3));
end $function$;
revoke all on function public.cash_close_all(text, text, date, numeric, text, text, jsonb) from public, anon, authenticated;

create or replace function public.cash_send_split(p_branch text, p_cargo numeric, p_materials numeric, p_reference text, p_notes text, p_date date, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare v_mo text := public.main_office_code(); a jsonb; b jsonb;
begin
    if v_mo is null then raise exception 'There is no Main Office yet.'; end if;
    if coalesce(p_cargo, 0) < 0 or coalesce(p_materials, 0) < 0 then raise exception 'Amounts cannot be below zero.'; end if;
    if coalesce(p_cargo, 0) = 0 and coalesce(p_materials, 0) = 0 then raise exception 'Enter an amount above zero.'; end if;
    if coalesce(p_materials, 0) > 0 and not public.is_money_account(v_mo, '1001') then
        raise exception 'Main Office has no packing materials cash. Turn it on in Branch Network first.';
    end if;
    if coalesce(p_cargo, 0) > 0 then
        a := public.money_transfer(p_branch, '1000', v_mo, '1000', p_cargo, p_reference, coalesce(nullif(trim(p_notes), '') || ' · ', '') || 'Cargo cash', p_date, p_user_name);
    end if;
    if coalesce(p_materials, 0) > 0 then
        b := public.money_transfer(p_branch, '1001', v_mo, '1001', p_materials, p_reference, coalesce(nullif(trim(p_notes), '') || ' · ', '') || 'Packing materials cash', p_date, p_user_name);
    end if;
    return jsonb_build_object('cargo', a, 'materials', b);
end $function$;
revoke all on function public.cash_send_split(text, numeric, numeric, text, text, date, text) from public, anon, authenticated;
