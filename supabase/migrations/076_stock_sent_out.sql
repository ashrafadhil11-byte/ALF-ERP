-- 076: cargo stock with "Sent out", and the status "Departed Hub".
--   Cargo leaves a branch's stock when it is SENT OUT: a load or single pieces, by ourselves or with an agent.
--   That is separate from the status: the status may stay, become Departed Hub, or anything the staff choose.
--   booking_pieces.out_at   when the box left (null = still here)       out_id  the sending it left with (null = by its status)
--   A box also leaves by its status (Departed Hub, or Handed to Forwarding Agent and later) when nobody tapped Sent out,
--   and putting it On Hold afterwards does not bring it back.

-- ---------- 1. the new status ----------
-- left our hub, still in Oman: after Assigned Forwarding Agent (350), before export customs (410)
insert into public.statuses (code, label, customer_label, stage, sort, is_exception, notify_customer, requires, is_system, active)
values ('DEPARTED_HUB', 'Departed Hub', 'Left our hub', 3, 360, false, false, '{}', true, true)
on conflict (code) do update set label = excluded.label, customer_label = excluded.customer_label, stage = excluded.stage, sort = excluded.sort, active = true;

-- ---------- 2. sendings ----------
create table if not exists public.stock_exits (
    id               bigint generated always as identity primary key,
    branch_code      text not null,
    kind             text not null check (kind in ('self', 'agent')),
    agent            text,
    consolidation_id bigint references public.consolidations (id) on delete set null,
    status_code      text,                       -- the status given with it (null = kept as it was)
    note             text,
    out_at           timestamptz not null default now(),
    created_at       timestamptz not null default now(),
    created_by       uuid,
    created_by_name  text
);
create table if not exists public.stock_exit_items (
    exit_id    bigint not null references public.stock_exits (id) on delete cascade,
    booking_id uuid not null references public.bookings (id) on delete cascade,
    pieces     integer[] not null,
    before     jsonb not null default '{}',      -- box number → the status it had, for putting it back
    back_at    timestamptz,
    back_by    text,
    primary key (exit_id, booking_id)
);
create index if not exists stock_exits_branch_idx on public.stock_exits (branch_code, created_at desc);
create index if not exists stock_exits_load_idx on public.stock_exits (consolidation_id);
create index if not exists stock_exit_items_booking_idx on public.stock_exit_items (booking_id);
alter table public.stock_exits enable row level security;        -- no policies: the API only
alter table public.stock_exit_items enable row level security;

alter table public.booking_pieces add column if not exists out_at timestamptz;
alter table public.booking_pieces add column if not exists out_id bigint references public.stock_exits (id) on delete set null;
alter table public.booking_pieces add column if not exists stock_checked_at timestamptz;   -- "it is still here"
create index if not exists booking_pieces_out_idx on public.booking_pieces (out_id);

-- the status says it left: it leaves the stock too. Moved back to before that: it is here again.
create or replace function public.booking_piece_left() returns trigger
language plpgsql set search_path to 'public' as $$
declare o public.statuses%rowtype; n public.statuses%rowtype;
begin
    select * into n from public.statuses where code = new.status_code;
    if n.code is null or n.is_exception then return new; end if;
    if n.sort >= 430 or n.code = 'DEPARTED_HUB' then
        new.out_at := coalesce(new.out_at, now());
    elsif new.out_at is not null and new.out_id is null then
        select * into o from public.statuses where code = old.status_code;
        if n.sort < 360 or n.sort < coalesce(o.sort, 0) then new.out_at := null; end if;
    end if;
    return new;
end $$;
drop trigger if exists booking_piece_left on public.booking_pieces;
create trigger booking_piece_left before update of status_code on public.booking_pieces
    for each row when (old.status_code is distinct from new.status_code) execute function public.booking_piece_left();

-- boxes that already left (they are not in stock today either; now a later hold keeps them out)
update public.booking_pieces p set out_at = p.updated_at from public.statuses s
 where s.code = p.status_code and not s.is_exception and s.sort >= 430 and p.out_at is null;

-- ---------- 3. what is in stock ----------
create or replace view public.stock_boxes with (security_invoker = true) as
select p.booking_id, p.piece_no, p.at_branch, p.status_code, coalesce(s.sort, 0) as sort, coalesce(s.is_exception, false) as held,
       coalesce(p.weight, b.weight / greatest(coalesce(b.pieces, 1), 1), 0) as kg,
       greatest(p.updated_at, p.stock_checked_at) as seen_at,
       (select ci.consolidation_id from public.consolidation_items ci where ci.booking_id = p.booking_id
           and (ci.pieces is null or p.piece_no = any(ci.pieces)) order by ci.consolidation_id desc limit 1) as load_id
from public.booking_pieces p
join public.bookings b on b.id = p.booking_id
left join public.statuses s on s.code = coalesce(p.status_code, b.current_status_code)
where p.at_branch is not null and p.out_at is null
  and not coalesce(b.archived, false)
  and coalesce(p.status_code, b.current_status_code) not in ('CANCELLED', 'RETURNED_TO_SHIPPER', 'DELIVERED')
  and coalesce(s.sort, 0) < 430
  and not exists (select 1 from public.transfers t where t.booking_id = b.id and t.status = 'pending'
                    and (t.pieces is null or p.piece_no = any(t.pieces)));
revoke all on public.stock_boxes from public, anon, authenticated;
grant select on public.stock_boxes to service_role;

-- one line per shipment and group: waiting · load · booked (not received yet)
create or replace function public.stock_now(p_branch text)
returns table (awb text, consignee text, dest_city text, dest_country text, current_status text, grp text, load_id bigint,
               boxes integer[], boxes_total integer, weight numeric, seen_at timestamptz)
language sql stable set search_path to 'public' as $$
    select b.awb, b.consignee, b.dest_city, b.dest_country, b.current_status, g.grp, g.load_id, g.boxes,
           (select count(*)::int from public.booking_pieces x where x.booking_id = b.id), g.kg, g.seen_at
    from (select x.booking_id, x.load_id,
                 case when x.load_id is not null then 'load' when x.sort < 230 and not x.held then 'booked' else 'waiting' end as grp,
                 array_agg(x.piece_no order by x.piece_no) as boxes, round(sum(x.kg), 2) as kg, max(x.seen_at) as seen_at
            from public.stock_boxes x where x.at_branch = p_branch group by 1, 2, 3) g
    join public.bookings b on b.id = g.booking_id
    order by g.seen_at desc, b.awb;
$$;

-- the loads with boxes still in stock: here, or made here
create or replace function public.stock_loads(p_branch text)
returns table (id bigint, mawb text, kind text, mode text, carrier text, flight_no text, vessel text, departure_date date, closed boolean, origin_branch text,
               shipments integer, boxes integer, weight numeric, shipments_here integer, boxes_here integer, weight_here numeric)
language sql stable set search_path to 'public' as $$
    select c.id, c.mawb, c.kind, c.mode, c.carrier, c.flight_no, c.vessel, c.departure_date, c.closed, c.origin_branch,
           count(distinct x.booking_id)::int, count(*)::int, round(sum(x.kg), 2),
           (count(distinct x.booking_id) filter (where x.at_branch = p_branch))::int, (count(*) filter (where x.at_branch = p_branch))::int,
           coalesce(round(sum(x.kg) filter (where x.at_branch = p_branch), 2), 0)
    from public.stock_boxes x join public.consolidations c on c.id = x.load_id
    group by c.id
    having c.origin_branch = p_branch or count(*) filter (where x.at_branch = p_branch) > 0
    order by c.departure_date nulls last, c.id;
$$;

create or replace function public.cargo_stock(p_branch text)
returns table (awb text, consignee text, dest_city text, dest_country text, current_status text, boxes_total integer,
               boxes integer[], weight numeric, cbm numeric, since timestamptz)
language sql stable set search_path to 'public' as $$
    select b.awb, b.consignee, b.dest_city, b.dest_country, b.current_status,
           (select count(*)::int from public.booking_pieces x where x.booking_id = b.id),
           array_agg(p.piece_no order by p.piece_no),
           round(sum(coalesce(p.weight, b.weight / greatest(coalesce(b.pieces, 1), 1), 0)), 2),
           round(sum(coalesce(p.l, 0) * coalesce(p.w, 0) * coalesce(p.h, 0)) / 1000000.0, 3),
           max(p.updated_at)
    from public.booking_pieces p
    join public.bookings b on b.id = p.booking_id
    left join public.statuses s on s.code = coalesce(p.status_code, b.current_status_code)
    where p.at_branch = p_branch
      and p.out_at is null                                      -- not sent out
      and not coalesce(b.archived, false)
      and coalesce(p.status_code, b.current_status_code) not in ('CANCELLED', 'RETURNED_TO_SHIPPER', 'DELIVERED')
      and coalesce(s.sort, 0) < 430
      and not exists (select 1 from public.transfers t where t.booking_id = b.id and t.status = 'pending' and t.from_branch = p_branch
                      and (t.pieces is null or p.piece_no = any(t.pieces)))
    group by b.id
    order by max(p.updated_at) desc;
$$;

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
          and p.out_at is null                                                            -- not sent out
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

create or replace function public.transfer_outbound(
    p_awbs text[], p_from text, p_to text, p_vehicle text, p_driver text, p_seal text, p_notes text,
    p_user_id uuid, p_user_name text, p_pieces jsonb default null
) returns jsonb
language plpgsql set search_path to 'public' as $$
declare
    m public.transfer_manifests%rowtype;
    b public.bookings%rowtype;
    v_awb text; v_to_name text; v_to_type text; v_here integer[]; v_sel integer[]; v_total integer; v_note text;
begin
    if coalesce(trim(p_to), '') = '' or upper(p_to) = upper(p_from) then raise exception 'Choose a different destination branch.'; end if;
    select branch_name, branch_type into v_to_name, v_to_type from public.branches where branch_code = p_to;
    if not found then raise exception 'Branch % not found.', p_to; end if;
    if v_to_type = 'main_office' then raise exception 'Cargo goes to a branch or the warehouse, not to Main Office.'; end if;
    if coalesce(array_length(p_awbs, 1), 0) = 0 then raise exception 'Scan at least one shipment.'; end if;
    insert into public.transfer_manifests (from_branch, to_branch, vehicle, driver, seal_no, notes, created_by, created_by_name)
    values (p_from, p_to, nullif(trim(p_vehicle), ''), nullif(trim(p_driver), ''), nullif(trim(p_seal), ''), nullif(trim(p_notes), ''), p_user_id, p_user_name)
    returning * into m;
    update public.transfer_manifests set manifest_no = 'TR-' || p_from || '-' || lpad(m.id::text, 5, '0') where id = m.id
    returning * into m;
    foreach v_awb in array p_awbs loop
        select * into b from public.bookings where awb = upper(trim(v_awb)) for update;
        if not found then raise exception 'Booking % not found', v_awb; end if;
        if b.current_stage >= 8 or b.current_status_code = 'CANCELLED' then raise exception 'Booking % is closed (%).', b.awb, b.current_status; end if;
        if exists (select 1 from public.transfers where booking_id = b.id and status = 'pending') then
            raise exception 'Booking % is already in transit on another manifest.', b.awb;
        end if;
        v_here := (select array_agg(piece_no order by piece_no) from public.booking_pieces where booking_id = b.id and at_branch = p_from and out_at is null);
        if v_here is null then raise exception 'No box of % is at %.', b.awb, p_from; end if;
        select count(*) into v_total from public.booking_pieces where booking_id = b.id;
        v_sel := v_here;
        if p_pieces ? b.awb then
            select array_agg(distinct x::integer order by x::integer) into v_sel from jsonb_array_elements_text(p_pieces -> b.awb) x where x::integer = any(v_here);
            if v_sel is null or cardinality(v_sel) = 0 then raise exception 'Tick at least one box of % that is at %.', b.awb, p_from; end if;
        end if;
        if cardinality(v_sel) >= v_total then v_sel := null; end if;          -- null = the whole shipment
        v_note := case when v_sel is not null then 'Boxes ' || array_to_string(v_sel, ', ') || ' of ' || v_total || ' • ' else '' end;
        insert into public.transfers (booking_id, from_branch, to_branch, sent_by, manifest_id, pieces)
        values (b.id, p_from, p_to, p_user_id, m.id, v_sel);
        if b.current_sort < 310 then
            perform public.set_status_pieces(b.awb, v_sel, 'OUTBOUND_HUB', p_user_id, p_user_name, p_from, null,
                                             'To: ' || p_to || ' • ' || m.manifest_no, false, 'scan');
        else
            perform public.add_event(b.id, 'Sent to ' || coalesce(v_to_name, p_to), v_note || m.manifest_no, p_user_id, p_user_name, p_from);
        end if;
    end loop;
    return jsonb_build_object('id', m.id, 'manifest_no', m.manifest_no, 'count', array_length(p_awbs, 1));
end $$;

create or replace function public.transfer_inbound(p_awbs text[], p_branch text, p_user_id uuid, p_user_name text, p_note text default null, p_pieces jsonb default null)
returns jsonb
language plpgsql set search_path to 'public' as $$
declare
    v_awb text;
    b public.bookings%rowtype;
    t public.transfers%rowtype;
    v_from_name text; v_total integer; v_sent integer[]; v_got integer[]; v_missing integer[]; v_box text; v_remark text;
    out jsonb := '[]'::jsonb;
    v_ids bigint[] := '{}';
begin
    foreach v_awb in array p_awbs loop
        select * into b from public.bookings where awb = upper(trim(v_awb)) for update;
        if not found then out := out || jsonb_build_object('awb', upper(trim(v_awb)), 'result', 'not_found'); continue; end if;
        select * into t from public.transfers where booking_id = b.id and status = 'pending' for update;
        if not found then
            out := out || jsonb_build_object('awb', b.awb, 'result', case when public.boxes_at(b.id, p_branch) is not null then 'already_here' else 'not_expected' end);
            continue;
        end if;
        if t.to_branch <> p_branch then
            out := out || jsonb_build_object('awb', b.awb, 'result', 'wrong_branch', 'to_branch', t.to_branch);
            continue;
        end if;
        select count(*) into v_total from public.booking_pieces where booking_id = b.id;
        v_sent := coalesce(t.pieces, (select array_agg(piece_no order by piece_no) from public.booking_pieces where booking_id = b.id));
        v_got := v_sent;
        if p_pieces ? b.awb then
            select array_agg(distinct x::integer order by x::integer) into v_got from jsonb_array_elements_text(p_pieces -> b.awb) x where x::integer = any(v_sent);
            if v_got is null or cardinality(v_got) = 0 then
                out := out || jsonb_build_object('awb', b.awb, 'result', 'no_boxes');
                continue;
            end if;
        end if;
        select array_agg(x order by x) into v_missing from unnest(v_sent) x where not (x = any(v_got));
        v_box := case when v_missing is not null then 'Received boxes ' || array_to_string(v_got, ', ') || ' of ' || v_total || ' — MISSING box ' || array_to_string(v_missing, ', ')
                      when t.pieces is not null then 'Boxes ' || array_to_string(v_got, ', ') || ' of ' || v_total end;
        v_remark := nullif(concat_ws(' • ', v_box, nullif(trim(p_note), '')), '');
        update public.transfers set status = 'received', inbound_at = now(), received_by = p_user_id, note = v_remark,
               received_pieces = case when v_missing is null and t.pieces is null then null else v_got end, missing_pieces = v_missing
        where id = t.id;
        -- the boxes that arrived are here now; missing ones are in nobody's stock until found
        update public.booking_pieces set at_branch = p_branch, out_at = null, out_id = null, updated_at = now() where booking_id = b.id and piece_no = any(v_got);
        if v_missing is not null then
            update public.booking_pieces set at_branch = null, updated_at = now() where booking_id = b.id and piece_no = any(v_missing);
        end if;
        -- the shipment belongs to the receiver once no box is left at the sender
        if public.boxes_at(b.id, t.from_branch) is null then
            update public.bookings set branch_code = p_branch, updated_at = now() where id = b.id;
        else
            update public.bookings set updated_at = now() where id = b.id;
        end if;
        select branch_name into v_from_name from public.branches where branch_code = t.from_branch;
        if b.current_status_code = 'OUTBOUND_HUB' then
            perform public.set_status_pieces(b.awb, case when cardinality(v_got) >= v_total then null else v_got end, 'ARRIVED_ORIGIN_HUB', p_user_id, p_user_name, p_branch, null,
                                             concat_ws(' • ', 'From: ' || t.from_branch, case when v_missing is not null then 'MISSING box ' || array_to_string(v_missing, ', ') end, nullif(trim(p_note), '')), false, 'scan');
        else
            perform public.add_event(b.id, 'Received at ' || p_branch || ' from ' || coalesce(v_from_name, t.from_branch), v_remark, p_user_id, p_user_name, p_branch);
        end if;
        if t.manifest_id is not null then v_ids := array_append(v_ids, t.manifest_id); end if;
        out := out || jsonb_build_object('awb', b.awb, 'result', case when v_missing is null then 'received' else 'received_short' end,
                                         'manifest_id', t.manifest_id, 'missing', to_jsonb(v_missing), 'boxes', v_total);
    end loop;

    update public.transfer_manifests m set
        status = case when exists (select 1 from public.transfers x where x.manifest_id = m.id and x.status = 'pending') then 'partial' else 'received' end,
        received_at = coalesce(m.received_at, now()),
        received_by_name = coalesce(m.received_by_name, p_user_name)
    where m.id = any(v_ids);
    return out;
end $$;

-- ---------- 5. sent out ----------
-- p_items: [{ "awb": "…", "pieces": [1,2] }] (pieces left out = all its boxes here), or p_load: a load
-- (p_whole: every box of the load wherever it is listed; otherwise only the boxes at p_branch).
create or replace function public.stock_send_out(
    p_branch text, p_items jsonb, p_load bigint, p_whole boolean, p_kind text, p_agent text, p_docket text, p_dockets jsonb,
    p_code text, p_at timestamptz, p_note text, p_user_id uuid, p_user_name text
) returns jsonb
language plpgsql set search_path to 'public' as $$
declare
    x public.stock_exits%rowtype; b public.bookings%rowtype; st public.statuses%rowtype; c public.consolidations%rowtype;
    r record; v_boxes integer[]; v_move integer[]; v_total integer; v_docket text; v_remark text; v_other text;
    v_agent text := nullif(trim(p_agent), ''); v_at timestamptz := coalesce(p_at, now());
    v_awbs text[] := '{}'; n_boxes integer := 0;
begin
    if p_kind not in ('self', 'agent') then raise exception 'Who is taking it: ourselves or an agent?'; end if;
    if p_kind = 'agent' and v_agent is null then raise exception 'Choose the agent.'; end if;
    if v_at > now() + interval '5 minutes' then raise exception 'The time it left cannot be in the future.'; end if;
    if p_code is not null then
        select * into st from public.statuses where code = p_code and active and not is_exception and sort between 360 and 520 and requires = '{}';
        if not found then raise exception 'Choose another status for cargo that is sent out.'; end if;
        if p_code = 'HANDED_TO_AGENT' and p_kind <> 'agent' then raise exception '"%" needs an agent.', st.label; end if;
    end if;
    if p_load is not null then
        select * into c from public.consolidations where id = p_load for update;
        if not found then raise exception 'Load not found.'; end if;
    end if;
    insert into public.stock_exits (branch_code, kind, agent, consolidation_id, status_code, note, out_at, created_by, created_by_name)
    values (p_branch, p_kind, case when p_kind = 'agent' then v_agent end, p_load, p_code, nullif(trim(p_note), ''), v_at, p_user_id, p_user_name)
    returning * into x;

    for r in
        select k.id, i.pieces from (
            select upper(trim(e ->> 'awb')) as awb, case when jsonb_typeof(e -> 'pieces') = 'array' then array(select (jsonb_array_elements_text(e -> 'pieces'))::integer) end as pieces
              from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e where p_load is null) i
        left join public.bookings k on k.awb = i.awb
        union all
        select distinct s.booking_id, null::integer[] from public.stock_boxes s where p_load is not null and s.load_id = p_load and (p_whole or s.at_branch = p_branch)
        order by 1
    loop
        if r.id is null then raise exception 'A shipment was not found. Open the page again.'; end if;
        select * into b from public.bookings where id = r.id for update;          -- two people sending the same one: the second sees it is gone
        select array_agg(s.piece_no order by s.piece_no) into v_boxes from public.stock_boxes s
         where s.booking_id = b.id and (r.pieces is null or s.piece_no = any(r.pieces))
           and case when p_load is null then s.at_branch = p_branch else s.load_id = p_load and (p_whole or s.at_branch = p_branch) end;
        if v_boxes is null or cardinality(v_boxes) < coalesce(cardinality(r.pieces), 0) then
            if p_load is not null then continue; end if;
            raise exception '% is not in stock at % any more.', b.awb, p_branch;
        end if;
        if p_load is null then
            select l.mawb into v_other from public.stock_boxes s join public.consolidations l on l.id = s.load_id
             where s.booking_id = b.id and s.piece_no = any(v_boxes) limit 1;
            if found then raise exception '% is in load %. Send out the load, or take it out of the load first.', b.awb, v_other; end if;
        end if;
        select count(*) into v_total from public.booking_pieces where booking_id = b.id;

        v_docket := null;
        if p_kind = 'agent' then
            v_docket := coalesce(nullif(trim(p_dockets ->> b.awb), ''), nullif(trim(p_docket), ''), case when lower(b.fwd_agent) = lower(v_agent) then nullif(b.fwd_docket, '') end);
            if v_docket is null then raise exception 'Enter the docket number for %.', b.awb; end if;
            if cardinality(v_boxes) >= v_total or b.fwd_agent is null then
                update public.bookings set fwd_agent = v_agent, fwd_docket = v_docket where id = b.id;
            end if;
        end if;
        v_remark := nullif(concat_ws(' • ', nullif(trim(p_note), ''), 'MAWB: ' || c.mawb, 'Agent: ' || case when p_kind = 'agent' then v_agent end || ' / ' || v_docket), '');

        insert into public.stock_exit_items (exit_id, booking_id, pieces, before)
        select x.id, b.id, v_boxes, jsonb_object_agg(p.piece_no::text, p.status_code) from public.booking_pieces p where p.booking_id = b.id and p.piece_no = any(v_boxes);

        -- the status: only boxes that are not further along already
        v_move := null;
        if p_code is not null then
            select array_agg(p.piece_no order by p.piece_no) into v_move from public.booking_pieces p join public.statuses s on s.code = p.status_code
             where p.booking_id = b.id and p.piece_no = any(v_boxes) and case when s.is_exception then b.current_sort else s.sort end < st.sort;
        end if;
        if v_move is not null then
            perform public.set_status_pieces(b.awb, v_move, p_code, p_user_id, p_user_name, p_branch, null, v_remark, false, 'scan', v_at);
        else
            perform public.add_event(b.id, 'Sent out', concat_ws(' • ', case when cardinality(v_boxes) < v_total then 'Boxes ' || array_to_string(v_boxes, ', ') || ' of ' || v_total end, v_remark), p_user_id, p_user_name, p_branch);
        end if;
        update public.booking_pieces set out_at = v_at, out_id = x.id where booking_id = b.id and piece_no = any(v_boxes);
        v_awbs := array_append(v_awbs, b.awb); n_boxes := n_boxes + cardinality(v_boxes);
    end loop;

    if cardinality(v_awbs) = 0 then raise exception 'Nothing to send out: it is not in stock any more.'; end if;
    if p_load is not null and p_whole and not c.closed then
        update public.consolidations set closed = true, closed_at = now() where id = p_load;
    end if;
    return jsonb_build_object('id', x.id, 'awbs', v_awbs, 'shipments', cardinality(v_awbs), 'boxes', n_boxes);
end $$;

-- sent out by mistake: the boxes are here again, with the status they had
create or replace function public.stock_put_back(p_exit bigint, p_awb text, p_user_id uuid, p_user_name text) returns jsonb
language plpgsql set search_path to 'public' as $$
declare x public.stock_exits%rowtype; i public.stock_exit_items%rowtype; b public.bookings%rowtype; r record; v_boxes integer[]; v_total integer;
begin
    select * into x from public.stock_exits where id = p_exit;
    if not found then raise exception 'Sending not found.'; end if;
    select * into b from public.bookings where awb = upper(trim(p_awb)) for update;
    if not found then raise exception 'Booking % not found', p_awb; end if;
    select * into i from public.stock_exit_items where exit_id = x.id and booking_id = b.id for update;
    if not found or i.back_at is not null then raise exception '% is back in stock already.', b.awb; end if;
    select array_agg(piece_no order by piece_no) into v_boxes from public.booking_pieces where booking_id = b.id and out_id = x.id;
    if v_boxes is null then raise exception '% has moved on since then.', b.awb; end if;
    -- any other status given since that says it left: that must be corrected first
    select s.label into r from public.booking_pieces p join public.statuses s on s.code = p.status_code
     where p.booking_id = b.id and p.piece_no = any(v_boxes) and not s.is_exception and (s.sort >= 430 or s.code = 'DEPARTED_HUB')
       and p.status_code is distinct from x.status_code limit 1;
    if found then raise exception '% is "%" now. Only cargo that has not moved on can be put back.', b.awb, r.label; end if;

    update public.booking_pieces set out_at = null, out_id = null, stock_checked_at = now() where booking_id = b.id and piece_no = any(v_boxes);
    for r in select i.before ->> p.piece_no::text as code, array_agg(p.piece_no) as nos from public.booking_pieces p
              where p.booking_id = b.id and p.piece_no = any(v_boxes) and p.status_code = x.status_code
                and i.before ->> p.piece_no::text is distinct from p.status_code group by 1 loop
        perform public.set_status_pieces(b.awb, r.nos, r.code, p_user_id, p_user_name, x.branch_code, null, 'Put back in stock', true, 'scan');
    end loop;
    select count(*) into v_total from public.booking_pieces where booking_id = b.id;
    perform public.add_event(b.id, 'Put back in stock', case when cardinality(v_boxes) < v_total then 'Boxes ' || array_to_string(v_boxes, ', ') || ' of ' || v_total end, p_user_id, p_user_name, x.branch_code);
    update public.stock_exit_items set back_at = now(), back_by = p_user_name where exit_id = x.id and booking_id = b.id;
    return jsonb_build_object('awb', b.awb, 'boxes', cardinality(v_boxes));
end $$;

-- "it is still here": the reminder starts again from today
create or replace function public.stock_still_here(p_branch text, p_awbs text[]) returns integer
language sql set search_path to 'public' as $$
    with u as (update public.booking_pieces p set stock_checked_at = now() from public.stock_boxes s join public.bookings b on b.id = s.booking_id
                where s.at_branch = p_branch and b.awb = any(p_awbs) and p.booking_id = s.booking_id and p.piece_no = s.piece_no returning p.booking_id)
    select count(distinct booking_id)::int from u;
$$;

revoke all on function public.stock_now(text), public.stock_loads(text), public.stock_still_here(text, text[]), public.stock_put_back(bigint, text, uuid, text),
    public.stock_send_out(text, jsonb, bigint, boolean, text, text, text, jsonb, text, timestamptz, text, uuid, text), public.booking_piece_left() from public, anon, authenticated;
grant execute on function public.stock_now(text), public.stock_loads(text), public.stock_still_here(text, text[]), public.stock_put_back(bigint, text, uuid, text),
    public.stock_send_out(text, jsonb, bigint, boolean, text, text, text, jsonb, text, timestamptz, text, uuid, text) to service_role;
