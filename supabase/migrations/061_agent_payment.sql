-- 061: pay an agent / supplier one amount across their open bills (Main Office → Payments → Pay agent).
-- The amount goes to the oldest bills first, or as the user splits it (p_alloc = [{kind, id, amount}]).
-- Each bill gets its own payment (bill_pay_from: one SPY no. per bill, same reference). One transaction:
-- all of it is saved, or none of it.
create or replace function public.agent_pay(p_supplier_id bigint, p_amount numeric, p_pay_branch text, p_pay_account text,
                                            p_reference text, p_user_name text, p_alloc jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
    v_amt numeric := round(p_amount, 3);
    v_cur text := public.branch_currency(p_pay_branch);
    v_owed numeric;
    v_left numeric;
    v_part numeric;
    v_sum numeric := 0;
    v_pays jsonb := '[]'::jsonb;
    r record;
    a jsonb;
begin
    if v_amt is null or v_amt <= 0 then raise exception 'Enter an amount above zero.'; end if;
    if p_supplier_id is null then raise exception 'Choose the agent / supplier.'; end if;

    drop table if exists _open;
    -- every open bill of this agent in the paying office's currency, oldest first
    create temp table _open on commit drop as
    select 'cost'::text kind, id, bill_date d, amount - paid owed from public.cost_bills
     where supplier_id = p_supplier_id and status in ('unpaid', 'partial') and upper(currency) = upper(v_cur)
    union all
    select 'purchase', id, purchase_date, total - paid from public.purchases
     where supplier_id = p_supplier_id and status in ('unpaid', 'partial') and upper(currency) = upper(v_cur);

    select coalesce(sum(owed), 0) into v_owed from _open;
    if v_owed <= 0 then raise exception 'Nothing is owed to this agent in %.', v_cur; end if;
    if v_amt > v_owed then raise exception 'Amount is more than this agent is owed (% %).', v_cur, v_owed; end if;

    if p_alloc is null or jsonb_typeof(p_alloc) <> 'array' or jsonb_array_length(p_alloc) = 0 then
        v_left := v_amt;
        for r in select * from _open order by d, id loop
            exit when v_left <= 0;
            v_part := least(v_left, r.owed);
            v_pays := v_pays || public.bill_pay_from(r.kind, r.id, v_part, p_pay_branch, p_pay_account, p_reference, p_user_name);
            v_left := v_left - v_part;
        end loop;
    else
        for a in select * from jsonb_array_elements(p_alloc) loop
            v_part := round(coalesce((a->>'amount')::numeric, 0), 3);
            continue when v_part = 0;
            if v_part < 0 then raise exception 'A bill''s amount can''t be below zero.'; end if;
            if not exists (select 1 from _open where kind = a->>'kind' and id = (a->>'id')::bigint) then
                raise exception 'That bill is not an open bill of this agent.';
            end if;
            v_pays := v_pays || public.bill_pay_from(a->>'kind', (a->>'id')::bigint, v_part, p_pay_branch, p_pay_account, p_reference, p_user_name);
            v_sum := v_sum + v_part;
        end loop;
        if v_sum <> v_amt then raise exception 'The bills add up to % %, not % %.', v_cur, v_sum, v_cur, v_amt; end if;
    end if;

    return jsonb_build_object('payments', v_pays, 'paid', v_amt, 'still_owed', v_owed - v_amt, 'currency', v_cur);
end;
$$;
revoke all on function public.agent_pay(bigint, numeric, text, text, text, text, jsonb) from public, anon, authenticated;
