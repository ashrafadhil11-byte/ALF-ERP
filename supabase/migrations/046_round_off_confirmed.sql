-- 046: round-off above the small-difference limit, after staff confirm it on screen ("there is a big difference").
-- payment_record_round(…, p_big): p_big = true writes off whatever is left, however big; the receipt memo says it was
-- a confirmed big round-off. The old six-argument form keeps the limit (round_off_limit) as before.

create or replace function public.payment_record_round(p_invoice_id bigint, p_amount numeric, p_method text, p_reference text, p_user_name text, p_account text, p_big boolean)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare v_pay jsonb; i public.invoices%rowtype; v_left numeric; v_lim numeric; v_id bigint; v_big boolean;
begin
    if p_invoice_id is null then raise exception 'Round-off is only for a receipt on an invoice.'; end if;
    v_pay := public.payment_record(p_invoice_id => p_invoice_id, p_amount => p_amount, p_method => p_method, p_reference => p_reference,
                                   p_user_name => p_user_name, p_account => p_account);
    v_id := (v_pay->>'id')::bigint;
    select * into i from public.invoices where id = p_invoice_id for update;
    v_left := round(i.total - i.paid, 3);
    if v_left <= 0 then return v_pay; end if;
    v_lim := public.round_off_limit(i.currency, i.total);
    v_big := v_left > v_lim;
    if v_big and not coalesce(p_big, false) then
        raise exception 'Round-off is only for small differences (up to % %). % % is still due — confirm the big round-off, or record it as pending.', i.currency, v_lim, i.currency, v_left;
    end if;
    update public.payments set round_off = v_left where id = v_id;
    perform public.post_journal(current_date, i.branch_code, i.currency, 'roundoff', v_id,
        (v_pay->>'receipt_no') || case when v_big then ' big round-off (confirmed) on ' else ' round-off on ' end || i.invoice_no, p_user_name,
        jsonb_build_array(jsonb_build_object('account', '5810', 'debit', v_left), jsonb_build_object('account', '1100', 'credit', v_left)));
    update public.invoices set paid = paid + v_left, status = 'paid' where id = i.id;
    return v_pay || jsonb_build_object('round_off', v_left, 'big', v_big);
end;
$function$;
revoke all on function public.payment_record_round(bigint, numeric, text, text, text, text, boolean) from public, anon, authenticated;

-- the old form: small differences only
create or replace function public.payment_record_round(p_invoice_id bigint, p_amount numeric, p_method text, p_reference text, p_user_name text, p_account text default null)
returns jsonb language sql set search_path to 'public' as $$
    select public.payment_record_round(p_invoice_id, p_amount, p_method, p_reference, p_user_name, p_account, false)
$$;
