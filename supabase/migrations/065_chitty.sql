-- 065: Chitty / Kuri at Main Office. A fixed amount paid every month for N months; once the lot is won the pot is
-- received in one go, and instalments continue until the last month.
-- Books: an instalment is money put aside (Dr 1300 Chitty / Kuri, Cr cash/bank), not a cost. Winning: Dr cash/bank,
-- Cr 1300. When it is both won and fully paid, what is left on it is settled: paid in more than won → the difference
-- is the only expense (5900 Other expenses); won more than paid in → Other income (4010).
insert into public.accounts (code, name, type, is_system, active)
values ('1300', 'Chitty / Kuri', 'asset', true, true)
on conflict (code) do nothing;

create table if not exists public.chitties (
    id bigserial primary key,
    branch_code text not null references public.branches(branch_code),
    name text not null,
    organiser text,
    currency text not null,
    monthly_amount numeric(14,3) not null check (monthly_amount > 0),
    months int not null check (months between 1 and 240),
    start_month date not null,
    notes text,
    won_date date,
    won_amount numeric(14,3),
    won_account text,
    settled_at timestamptz,
    settled_amount numeric(14,3),
    created_by_name text,
    created_at timestamptz not null default now()
);
create table if not exists public.chitty_payments (
    id bigserial primary key,
    chitty_id bigint not null references public.chitties(id) on delete cascade,
    pay_date date not null,
    amount numeric(14,3) not null check (amount > 0),
    pay_account text not null,
    reference text,
    entry_id bigint,
    created_by_name text,
    created_at timestamptz not null default now()
);
create index if not exists chitty_payments_chitty on public.chitty_payments(chitty_id);
alter table public.chitties enable row level security;
alter table public.chitty_payments enable row level security;

create or replace function public.chitty_list(p_branch text)
returns table(id bigint, name text, organiser text, currency text, monthly_amount numeric, months int, start_month date, notes text,
              total numeric, paid numeric, months_paid int, months_left int, still_to_pay numeric,
              won_date date, won_amount numeric, won_account text, settled_at timestamptz, settled_amount numeric, last_paid date)
language sql stable set search_path to 'public' as $$
    select c.id, c.name, c.organiser, c.currency, c.monthly_amount, c.months, c.start_month, c.notes,
           c.monthly_amount * c.months, coalesce(p.paid, 0),
           least(c.months, floor(coalesce(p.paid, 0) / c.monthly_amount + 0.0005)::int),
           greatest(c.months - floor(coalesce(p.paid, 0) / c.monthly_amount + 0.0005)::int, 0),
           greatest(c.monthly_amount * c.months - coalesce(p.paid, 0), 0),
           c.won_date, c.won_amount, c.won_account, c.settled_at, c.settled_amount, p.last_paid
      from public.chitties c
      left join (select chitty_id, sum(amount) paid, max(pay_date) last_paid from public.chitty_payments group by chitty_id) p on p.chitty_id = c.id
     where c.branch_code = p_branch
     order by (c.settled_at is not null), c.start_month desc, c.id desc;
$$;

-- once won and fully paid: settle what is left on the chitty (internal)
create or replace function public.chitty_settle(p_id bigint, p_user_name text)
returns numeric language plpgsql set search_path to 'public' as $$
declare c record; v_paid numeric; v_diff numeric;
begin
    select * into c from public.chitties where id = p_id;
    if c.settled_at is not null or c.won_date is null then return null; end if;
    select coalesce(sum(amount), 0) into v_paid from public.chitty_payments where chitty_id = p_id;
    if v_paid + 0.0005 < c.monthly_amount * c.months then return null; end if;
    v_diff := round(v_paid - c.won_amount, 3);   -- > 0: the organiser kept it (expense); < 0: a gain
    if v_diff <> 0 then
        perform public.post_journal(greatest(c.won_date, current_date), c.branch_code, c.currency, 'manual', null,
            'Chitty settled · ' || c.name || case when v_diff > 0 then ' · kept by the organiser' else ' · gain' end, p_user_name,
            case when v_diff > 0
                 then jsonb_build_array(jsonb_build_object('account', '5900', 'debit', v_diff), jsonb_build_object('account', '1300', 'credit', v_diff))
                 else jsonb_build_array(jsonb_build_object('account', '1300', 'debit', -v_diff), jsonb_build_object('account', '4010', 'credit', -v_diff)) end);
    end if;
    update public.chitties set settled_at = now(), settled_amount = v_diff where id = p_id;
    return v_diff;
end $$;

create or replace function public.chitty_save(p_branch text, p_name text, p_organiser text, p_monthly numeric, p_months int, p_start date, p_notes text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_id bigint;
begin
    if p_branch is distinct from public.main_office_code() then raise exception 'Chitty / Kuri is kept at Main Office only.'; end if;
    if nullif(trim(p_name), '') is null then raise exception 'Give the chitty a name.'; end if;
    if p_monthly is null or round(p_monthly, 3) <= 0 then raise exception 'Enter the monthly amount.'; end if;
    if p_months is null or p_months < 1 or p_months > 240 then raise exception 'Enter the number of months (1 to 240).'; end if;
    insert into public.chitties (branch_code, name, organiser, currency, monthly_amount, months, start_month, notes, created_by_name)
    values (p_branch, trim(p_name), nullif(trim(p_organiser), ''), public.branch_currency(p_branch), round(p_monthly, 3), p_months,
            date_trunc('month', coalesce(p_start, current_date))::date, nullif(trim(p_notes), ''), p_user_name)
    returning id into v_id;
    return jsonb_build_object('id', v_id);
end $$;

create or replace function public.chitty_pay(p_id bigint, p_amount numeric, p_pay_account text, p_date date, p_reference text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare c record; v_amt numeric := round(p_amount, 3); v_paid numeric; v_entry bigint; v_no int; v_set numeric;
begin
    perform pg_advisory_xact_lock(hashtext('chitty:' || p_id));
    select * into c from public.chitties where id = p_id;
    if c.id is null then raise exception 'Chitty not found.'; end if;
    if c.branch_code is distinct from public.main_office_code() then raise exception 'Chitty / Kuri is kept at Main Office only.'; end if;
    if c.settled_at is not null then raise exception 'This chitty is finished.'; end if;
    if v_amt is null or v_amt <= 0 then raise exception 'Enter an amount above zero.'; end if;
    if p_pay_account in ('1030', '1300') or not public.is_money_account(c.branch_code, p_pay_account) then raise exception 'Choose Main Office cash or a bank.'; end if;
    select coalesce(sum(amount), 0) into v_paid from public.chitty_payments where chitty_id = p_id;
    if v_paid + v_amt > c.monthly_amount * c.months + 0.0005 then
        raise exception 'Only % % is left to pay on this chitty.', c.currency, round(c.monthly_amount * c.months - v_paid, 3);
    end if;
    v_no := least(c.months, floor((v_paid + v_amt) / c.monthly_amount + 0.0005)::int);
    v_entry := public.post_journal(coalesce(p_date, current_date), c.branch_code, c.currency, 'transfer', null,
        'Chitty instalment · ' || c.name || ' · month ' || greatest(v_no, 1) || ' of ' || c.months || coalesce(' · ' || nullif(trim(p_reference), ''), ''), p_user_name,
        jsonb_build_array(jsonb_build_object('account', '1300', 'debit', v_amt), jsonb_build_object('account', p_pay_account, 'credit', v_amt)));
    insert into public.chitty_payments (chitty_id, pay_date, amount, pay_account, reference, entry_id, created_by_name)
    values (p_id, coalesce(p_date, current_date), v_amt, p_pay_account, nullif(trim(p_reference), ''), v_entry, p_user_name);
    v_set := public.chitty_settle(p_id, p_user_name);
    return jsonb_build_object('entry_id', v_entry, 'paid', v_paid + v_amt, 'month', v_no, 'months', c.months,
        'still_to_pay', round(c.monthly_amount * c.months - v_paid - v_amt, 3), 'settled', v_set);
end $$;

create or replace function public.chitty_win(p_id bigint, p_amount numeric, p_account text, p_date date, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare c record; v_amt numeric := round(p_amount, 3); v_entry bigint; v_set numeric;
begin
    perform pg_advisory_xact_lock(hashtext('chitty:' || p_id));
    select * into c from public.chitties where id = p_id;
    if c.id is null then raise exception 'Chitty not found.'; end if;
    if c.branch_code is distinct from public.main_office_code() then raise exception 'Chitty / Kuri is kept at Main Office only.'; end if;
    if c.won_date is not null then raise exception 'This chitty is already marked as won.'; end if;
    if v_amt is null or v_amt <= 0 then raise exception 'Enter the amount received.'; end if;
    if p_account in ('1030', '1300') or not public.is_money_account(c.branch_code, p_account) then raise exception 'Choose Main Office cash or a bank.'; end if;
    v_entry := public.post_journal(coalesce(p_date, current_date), c.branch_code, c.currency, 'transfer', null,
        'Chitty won · ' || c.name, p_user_name,
        jsonb_build_array(jsonb_build_object('account', p_account, 'debit', v_amt), jsonb_build_object('account', '1300', 'credit', v_amt)));
    update public.chitties set won_date = coalesce(p_date, current_date), won_amount = v_amt, won_account = p_account where id = p_id;
    v_set := public.chitty_settle(p_id, p_user_name);
    return jsonb_build_object('entry_id', v_entry, 'settled', v_set);
end $$;

revoke all on function public.chitty_list(text) from public, anon, authenticated;
revoke all on function public.chitty_settle(bigint, text) from public, anon, authenticated;
revoke all on function public.chitty_save(text, text, text, numeric, int, date, text, text) from public, anon, authenticated;
revoke all on function public.chitty_pay(bigint, numeric, text, date, text, text) from public, anon, authenticated;
revoke all on function public.chitty_win(bigint, numeric, text, date, text) from public, anon, authenticated;
