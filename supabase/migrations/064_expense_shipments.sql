-- 064: an expense (transport, handling, customs ...) for particular shipments.
--   AWB(s): split by chargeable weight (equally when none has a weight); one row per shipment with its share.
--   MAWB / load: one row for the load; the load's own split (consolidation_allocation, CBM / weight) shares it out,
--   so it shows in the load's "Cost per shipment" and in shipment profit, never counted twice.
-- A voided expense drops out of both.
create table if not exists public.expense_links (
    id bigserial primary key,
    expense_id bigint not null references public.expenses(id) on delete cascade,
    booking_id uuid references public.bookings(id) on delete cascade,
    consolidation_id bigint references public.consolidations(id) on delete cascade,
    currency text not null,
    amount numeric(14,3) not null check (amount >= 0),
    created_at timestamptz not null default now(),
    check ((booking_id is null) <> (consolidation_id is null))
);
create index if not exists expense_links_expense on public.expense_links(expense_id);
create index if not exists expense_links_booking on public.expense_links(booking_id) where booking_id is not null;
create index if not exists expense_links_cons on public.expense_links(consolidation_id) where consolidation_id is not null;
alter table public.expense_links enable row level security;

create or replace function public.expense_link_shipments(p_expense_id bigint, p_booking_ids uuid[], p_consolidation_id bigint)
returns jsonb language plpgsql set search_path to 'public' as $$
declare e record; v_tot numeric; v_n int; v_left numeric; v_part numeric; r record; i int := 0; v_rows jsonb := '[]'::jsonb;
begin
    select id, amount, currency, void into e from public.expenses where id = p_expense_id;
    if e.id is null or e.void then raise exception 'Expense not found.'; end if;
    if exists (select 1 from public.expense_links where expense_id = p_expense_id) then raise exception 'This expense is already linked to shipments.'; end if;
    if p_consolidation_id is not null then
        if not exists (select 1 from public.consolidations where id = p_consolidation_id) then raise exception 'Load not found.'; end if;
        insert into public.expense_links (expense_id, consolidation_id, currency, amount) values (p_expense_id, p_consolidation_id, e.currency, e.amount);
        return jsonb_build_object('consolidation_id', p_consolidation_id, 'amount', e.amount);
    end if;
    if p_booking_ids is null or cardinality(p_booking_ids) = 0 then raise exception 'Add at least one AWB.'; end if;
    select coalesce(sum(coalesce(chargeable_weight, weight, 0)), 0), count(*) into v_tot, v_n from public.bookings where id = any(p_booking_ids);
    if v_n <> (select count(distinct x) from unnest(p_booking_ids) x) then raise exception 'One of the AWBs was not found.'; end if;
    v_left := e.amount;
    for r in select id, awb, coalesce(chargeable_weight, weight, 0) w from public.bookings where id = any(p_booking_ids) order by awb loop
        i := i + 1;
        v_part := case when i = v_n then v_left
                       when v_tot > 0 then round(e.amount * r.w / v_tot, 3)
                       else round(e.amount / v_n, 3) end;
        v_left := v_left - v_part;
        insert into public.expense_links (expense_id, booking_id, currency, amount) values (p_expense_id, r.id, e.currency, v_part);
        v_rows := v_rows || jsonb_build_object('awb', r.awb, 'amount', v_part);
    end loop;
    return jsonb_build_object('shares', v_rows);
end $$;
revoke all on function public.expense_link_shipments(bigint, uuid[], bigint) from public, anon, authenticated;

-- a load's costs: its bills plus expenses linked to it
create or replace function public.consolidation_allocation(p_id bigint)
 returns table(booking_id uuid, awb text, basis numeric, share numeric, currency text, allocated numeric)
 language sql stable set search_path to 'public'
as $function$
    with c as (select * from public.consolidations where id = p_id),
    items as (
        select b.id, b.awb, ci.pieces,
               case when (select kind from c) = 'container'
                    then (select coalesce(sum(coalesce(bp.l, 0) * coalesce(bp.w, 0) * coalesce(bp.h, 0)) / 1000000.0, 0)
                          from public.booking_pieces bp where bp.booking_id = b.id and (ci.pieces is null or bp.piece_no = any(ci.pieces)))
                    else coalesce(b.chargeable_weight, b.weight, 0)
                         * case when ci.pieces is null then 1
                                else cardinality(ci.pieces)::numeric / greatest((select count(*) from public.booking_pieces bp where bp.booking_id = b.id), 1) end
               end as basis
        from public.consolidation_items ci join public.bookings b on b.id = ci.booking_id
        where ci.consolidation_id = p_id
    ),
    tot as (select sum(basis) s, count(*) n from items),
    costs as (
        select x.currency, sum(x.amt) amt from (
            select cb.currency, cb.amount amt from public.cost_bills cb where cb.consolidation_id = p_id and cb.status <> 'void'
            union all
            select el.currency, el.amount from public.expense_links el join public.expenses e on e.id = el.expense_id and not e.void
             where el.consolidation_id = p_id
        ) x group by x.currency)
    select i.id, i.awb, round(i.basis, 4),
           case when t.s > 0 then i.basis / t.s else 1.0 / t.n end as share,
           k.currency,
           round(k.amt * case when t.s > 0 then i.basis / t.s else 1.0 / t.n end, 3)
    from items i cross join tot t cross join costs k
    where t.n > 0;
$function$;

-- shipment profit: expenses linked to the shipment count as its allocated cost
create or replace function public.shipment_profit(p_branch text, p_from date, p_to date)
 returns table(booking_id uuid, awb text, branch_code text, booked_at timestamp with time zone, consignee text, dest_country text, currency text, revenue numeric, direct_cost numeric, allocated_cost numeric, profit numeric)
 language sql stable set search_path to 'public'
as $function$
    with b as (
        select * from public.bookings
        where (p_branch is null or branch_code = p_branch)
          and (p_from is null or booked_at::date >= p_from) and (p_to is null or booked_at::date <= p_to)
    ),
    rev as (select i.booking_id, i.currency, sum(i.subtotal) amt from public.invoices i join b on b.id = i.booking_id where i.status <> 'void' group by 1, 2),
    dir as (select cb.booking_id, cb.currency, sum(cb.amount) amt from public.cost_bills cb join b on b.id = cb.booking_id where cb.status <> 'void' group by 1, 2),
    alc as (select x.booking_id, x.currency, sum(x.amt) amt from (
                select a.booking_id, a.currency, a.allocated amt
                  from public.consolidations c, lateral public.consolidation_allocation(c.id) a
                 where exists (select 1 from public.consolidation_items ci join b on b.id = ci.booking_id where ci.consolidation_id = c.id)
                union all
                select el.booking_id, el.currency, el.amount
                  from public.expense_links el join public.expenses e on e.id = el.expense_id and not e.void join b on b.id = el.booking_id
            ) x group by 1, 2),
    keys as (select booking_id, currency from rev union select booking_id, currency from dir union select booking_id, currency from alc)
    select b.id, b.awb, b.branch_code, b.booked_at, b.consignee, b.dest_country, k.currency,
           coalesce(r.amt, 0), coalesce(d.amt, 0), coalesce(a.amt, 0), coalesce(r.amt, 0) - coalesce(d.amt, 0) - coalesce(a.amt, 0)
    from keys k join b on b.id = k.booking_id
    left join rev r on r.booking_id = k.booking_id and r.currency = k.currency
    left join dir d on d.booking_id = k.booking_id and d.currency = k.currency
    left join alc a on a.booking_id = k.booking_id and a.currency = k.currency
    order by b.booked_at desc;
$function$;
