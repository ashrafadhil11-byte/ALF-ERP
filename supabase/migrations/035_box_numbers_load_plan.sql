-- 035 — Box numbers in a consolidation + stock for the load planner.
--   * consolidations.box_start: where box numbers begin — "401", "D1", "A-001" (letters + number; the number counts up,
--     keeping its zero padding). consolidation_boxes: one row per box loaded, its number (label) and loading order (seq).
--   * consolidation_number_boxes(id, renumber): gives the next numbers to boxes loaded but not numbered yet (in loading
--     order, an AWB's boxes together). Numbers stay once given (they are written on the boxes); renumber = start again.
--   * load_candidates(branches, dest): boxes waiting at those branches for that destination, not loaded anywhere,
--     not on the way between branches, not handed over — per shipment, with booking time (first come, first go).

alter table public.consolidations add column if not exists box_start text;

create table if not exists public.consolidation_boxes (
    consolidation_id bigint not null references public.consolidations (id) on delete cascade,
    booking_id       uuid not null references public.bookings (id) on delete cascade,
    piece_no         integer not null,
    seq              integer not null,
    label            text not null,
    created_at       timestamptz not null default now(),
    primary key (consolidation_id, booking_id, piece_no),
    unique (consolidation_id, label)
);
alter table public.consolidation_boxes enable row level security;   -- no policies: the API only

create or replace function public.box_label(p_start text, p_offset integer)
returns text language sql immutable as $$
    -- "401" + 2 → "403" · "D1" + 9 → "D10" · "A-001" + 1 → "A-002" · "D" + 0 → "D1"
    select coalesce(m[1], '') ||
           case when coalesce(m[2], '') like '0%' and length(m[2]) > 1
                then lpad(((m[2])::bigint + p_offset)::text, length(m[2]), '0')
                else (coalesce(nullif(m[2], '')::bigint, 1) + p_offset)::text end
    from (select regexp_match(coalesce(nullif(trim(p_start), ''), '1'), '^(.*?)(\d*)$') as m) x;
$$;

create or replace function public.consolidation_number_boxes(p_id bigint, p_renumber boolean default false)
returns integer language plpgsql set search_path to 'public' as $$
declare
    c       public.consolidations%rowtype;
    v_next  integer;
    v_new   integer := 0;
    r       record;
begin
    select * into c from public.consolidations where id = p_id for update;
    if not found then raise exception 'Consolidation not found.'; end if;
    -- boxes of shipments taken out again lose their number
    delete from public.consolidation_boxes x where x.consolidation_id = p_id
       and not exists (select 1 from public.consolidation_items ci where ci.consolidation_id = p_id and ci.booking_id = x.booking_id
                         and (ci.pieces is null or x.piece_no = any(ci.pieces)));
    if p_renumber then delete from public.consolidation_boxes where consolidation_id = p_id; end if;
    if c.box_start is null then return 0; end if;
    select coalesce(max(seq), 0) into v_next from public.consolidation_boxes where consolidation_id = p_id;
    for r in
        select ci.booking_id, p.piece_no
        from public.consolidation_items ci
        join public.booking_pieces p on p.booking_id = ci.booking_id and (ci.pieces is null or p.piece_no = any(ci.pieces))
        where ci.consolidation_id = p_id
          and not exists (select 1 from public.consolidation_boxes x where x.consolidation_id = p_id and x.booking_id = ci.booking_id and x.piece_no = p.piece_no)
        order by ci.added_at, ci.booking_id, p.piece_no
    loop
        v_next := v_next + 1;
        insert into public.consolidation_boxes (consolidation_id, booking_id, piece_no, seq, label)
        values (p_id, r.booking_id, r.piece_no, v_next, public.box_label(c.box_start, v_next - 1));
        v_new := v_new + 1;
    end loop;
    return v_new;
end $$;

create or replace function public.load_candidates(p_branches text[], p_dest text)
returns table (booking_id uuid, awb text, booked_at timestamptz, consignee text, dest_city text, dest_country text,
               booked_branch text, at_branches text[], boxes integer[], boxes_total integer, boxes_elsewhere integer, weight numeric)
language sql stable set search_path to 'public' as $$
    with avail as (
        select b.id, p.piece_no, p.at_branch, coalesce(p.weight, b.weight / greatest(coalesce(b.pieces, 1), 1), 0) as kg
        from public.booking_pieces p
        join public.bookings b on b.id = p.booking_id
        left join public.statuses s on s.code = coalesce(p.status_code, b.current_status_code)
        where p.at_branch is not null
          and (p_branches is null or p.at_branch = any(p_branches))
          and not coalesce(b.archived, false)
          and coalesce(p.status_code, b.current_status_code) not in ('CANCELLED', 'RETURNED_TO_SHIPPER', 'DELIVERED')
          and coalesce(s.sort, 0) < 430                                                   -- not handed to an agent yet
          and (p_dest is null or lower(b.dest_country) = lower(p_dest) or upper(coalesce(b.dest_country_code, '')) = upper(p_dest))
          and not exists (select 1 from public.transfers t where t.booking_id = b.id and t.status = 'pending'
                            and (t.pieces is null or p.piece_no = any(t.pieces)))         -- on the way between branches
          and not exists (select 1 from public.consolidation_items ci where ci.booking_id = b.id
                            and (ci.pieces is null or p.piece_no = any(ci.pieces)))       -- loaded already
          and not exists (select 1 from public.consolidation_items ci join public.consolidations c on c.id = ci.consolidation_id
                            where ci.booking_id = b.id and not c.closed)                  -- in an open load
    ),
    done as (                                                                             -- boxes shipped in an earlier load
        select ci.booking_id, count(*)::int as n from public.consolidation_items ci join public.booking_pieces p
          on p.booking_id = ci.booking_id and (ci.pieces is null or p.piece_no = any(ci.pieces)) group by ci.booking_id
    )
    select b.id, b.awb, b.booked_at, b.consignee, b.dest_city, b.dest_country, coalesce(b.booked_branch, b.branch_code),
           array_agg(distinct a.at_branch), array_agg(a.piece_no order by a.piece_no),
           (select count(*)::int from public.booking_pieces x where x.booking_id = b.id),
           (select count(*)::int from public.booking_pieces x where x.booking_id = b.id) - count(*)::int - coalesce(max(d.n), 0),
           round(sum(a.kg), 2)
    from avail a join public.bookings b on b.id = a.id left join done d on d.booking_id = b.id
    group by b.id
    order by b.booked_at;
$$;

revoke all on function public.consolidation_number_boxes(bigint, boolean) from public, anon, authenticated;
revoke all on function public.load_candidates(text[], text) from public, anon, authenticated;
