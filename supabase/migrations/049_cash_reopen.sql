-- 049: reopen a cash closing (admins only, checked in the API: super_admin / head_office).
--
-- Reopening a day removes its closing (both drawers: cargo cash and packing materials cash) so it can be closed again.
-- Only the last closed day of a branch can be reopened: the next day's opening comes from this count.
-- The over / short booked at closing is not deleted: a reversing entry on the same day cancels it, so the books keep
-- the history. Cash already sent to Main Office stays sent; the redo then counts what is left in the drawer.
-- Who reopened it and when is in the activity log (audit_log, written by api/router.js).

create or replace function public.cash_reopen(p_branch text, p_currency text, p_date date, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare c record; v_later date; n int := 0; v_undone numeric := 0;
begin
    select min(close_date) into v_later from public.cash_closings
    where branch_code = p_branch and currency = upper(p_currency) and close_date > p_date;
    if v_later is not null then
        raise exception 'Reopen % first: only the last closed day can be reopened.', to_char(v_later, 'DD Mon YYYY');
    end if;
    for c in select * from public.cash_closings
             where branch_code = p_branch and currency = upper(p_currency) and close_date = p_date order by id for update loop
        -- cancel the over / short of this closing (same day, so the day's books are right again)
        perform public.post_journal(c.close_date, c.branch_code, c.currency, 'closing', c.id,
            'Reopened ' || c.close_date || ': undo ' || lower(e.memo), p_user_name,
            (select jsonb_agg(jsonb_build_object('account', l.account_code, 'debit', l.credit, 'credit', l.debit)) from public.journal_lines l where l.entry_id = e.id))
        from public.journal_entries e
        where e.source = 'closing' and e.source_id = c.id and e.memo not like 'Reopened %';
        v_undone := v_undone + coalesce(c.difference, 0);
        delete from public.cash_closings where id = c.id;
        n := n + 1;
    end loop;
    if n = 0 then raise exception '% % is not closed for %.', p_branch, upper(p_currency), to_char(p_date, 'DD Mon YYYY'); end if;
    return jsonb_build_object('reopened', n, 'date', p_date, 'difference_undone', v_undone);
end $function$;
revoke all on function public.cash_reopen(text, text, date, text) from public, anon, authenticated;
