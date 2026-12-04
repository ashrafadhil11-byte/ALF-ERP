-- 050: money moved after a day was closed, but dated that same day, now counts in the next opening.
--
-- The opening of a day is the last closing's count plus what moved after that closed day. Until now "after" meant
-- "dated a later day", so cash sent to Main Office a minute after closing (dated the closed day) was never taken
-- off: Salalah 3 Dec closed at 256.000, then sent 250.000, and 4 Dec opened at 256.000 instead of 6.000.
-- Now an entry dated the closed day but made after the closing (created_at > closed_at) also counts.

create or replace function public.cash_day(p_branch text, p_currency text, p_date date, p_drawer text)
returns jsonb language sql stable set search_path to 'public' as $$
    with prev as (
        select counted, close_date, closed_at from public.cash_closings
        where branch_code = p_branch and currency = upper(p_currency) and drawer = p_drawer and close_date < p_date
        order by close_date desc limit 1
    ), g as (
        -- one line per document and day: a cash receipt whose packing part went to the other drawer counts once, net
        select e.entry_date, e.source, e.source_id,
               (e.entry_date = (select close_date from prev) and e.created_at > (select closed_at from prev)) as after_close,
               sum(l.debit - l.credit) as net
        from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
        where l.account_code = public.drawer_account(p_drawer) and e.branch_code = p_branch and e.currency = upper(p_currency)
          and e.source <> 'closing'
        group by 1, 2, 3, 4
    ), mv as (
        select coalesce(sum(net) filter (where entry_date = p_date and net > 0), 0) as cash_in,
               coalesce(-sum(net) filter (where entry_date = p_date and net < 0), 0) as cash_out,
               coalesce(sum(net) filter (where entry_date < p_date
                        and (entry_date > coalesce((select close_date from prev), '1900-01-01') or after_close)), 0) as since_last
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
