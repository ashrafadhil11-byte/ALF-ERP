-- 059: boxes of one shipment that move separately (e.g. 1 of 3 boxes handed to Delhivery, the other 2 still in transit).
--   * tracking_events.pieces: the boxes an update was for (null = every box). Before, only the remark said "Boxes 1 of 3".
--   * booking_pieces.delivery_agent / delivery_docket: a box's own delivery agent + docket (null = the shipment's).
--   * "Partially Delivered" (customers: "Partially delivered"): some boxes delivered, the others not yet.
--   * the shipment's status when its boxes differ (booking_status_from_boxes):
--       a hold / failed attempt / return on any box  -> that status
--       else some boxes delivered                     -> Partially Delivered
--       else                                          -> the status of the box furthest behind
--     and its step (stage / sort) is always the step of the box furthest behind, so it stays in the "in transit"
--     lists until every box is through.
--   * set_status (whole shipment) on a shipment whose boxes differ moves only the boxes that are not already further
--     (to move one box back, pick that box). Shipments whose boxes are all at the same status work exactly as before.

alter table public.tracking_events add column if not exists pieces integer[];
alter table public.booking_pieces add column if not exists delivery_agent text;
alter table public.booking_pieces add column if not exists delivery_docket text;

insert into public.statuses (code, label, customer_label, stage, sort, is_exception, notify_customer, requires, is_system, active)
values ('PARTIALLY_DELIVERED', 'Partially Delivered', 'Partially delivered', 7, 790, false, false, '{}', true, true)
on conflict (code) do update set label = excluded.label, customer_label = excluded.customer_label, stage = excluded.stage, sort = excluded.sort;

-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.booking_status_from_boxes(p_booking uuid) returns void
language plpgsql set search_path = public as $$
declare
    st public.statuses%rowtype; slow public.statuses%rowtype; v_codes integer;
begin
    select count(distinct status_code) into v_codes from public.booking_pieces where booking_id = p_booking;
    if coalesce(v_codes, 0) = 0 then return; end if;
    -- the box furthest behind (holds and other exceptions have no step of their own)
    select s.* into slow from public.booking_pieces p join public.statuses s on s.code = p.status_code
     where p.booking_id = p_booking and not s.is_exception order by s.stage, s.sort limit 1;
    if v_codes = 1 then
        select s.* into st from public.booking_pieces p join public.statuses s on s.code = p.status_code where p.booking_id = p_booking limit 1;
    else
        select s.* into st from public.booking_pieces p join public.statuses s on s.code = p.status_code
         where p.booking_id = p_booking and s.is_exception order by p.updated_at desc limit 1;
        if st.code is null then
            if exists (select 1 from public.booking_pieces p join public.statuses s on s.code = p.status_code
                        where p.booking_id = p_booking and s.stage >= 8) then
                select * into st from public.statuses where code = 'PARTIALLY_DELIVERED';
            else
                st := slow;
            end if;
        end if;
    end if;
    if st.code is null then return; end if;
    update public.bookings set
        current_status_code = st.code,
        current_status      = st.label,
        current_stage       = coalesce(slow.stage, current_stage),
        current_sort        = coalesce(slow.sort, current_sort),
        updated_at          = now()
     where id = p_booking;
end;
$$;
revoke all on function public.booking_status_from_boxes(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.set_status(p_awbs text[], p_code text, p_user_id uuid, p_user_name text, p_branch text,
    p_location text default null, p_remark text default null, p_event_at timestamptz default now(),
    p_allow_back boolean default false, p_source text default 'manual')
returns integer
language plpgsql set search_path = public as $$
declare
    st  public.statuses%rowtype;
    b   public.bookings%rowtype;
    n   integer := 0;
    v_awb text;
    v_total integer; v_split boolean; v_moved integer[];
begin
    select * into st from public.statuses where code = p_code and active;
    if not found then
        raise exception 'Unknown or inactive status: %', p_code;
    end if;
    if 'remark' = any(st.requires) and coalesce(trim(p_remark), '') = '' then
        raise exception 'Status "%" needs a remark', st.label;
    end if;
    foreach v_awb in array p_awbs loop
        select * into b from public.bookings where bookings.awb = upper(trim(v_awb)) for update;
        if not found then
            raise exception 'Booking % not found', v_awb;
        end if;
        if p_source = 'carrier_api' and not st.is_exception
           and (st.stage, st.sort) <= (b.current_stage, b.current_sort) then
            continue;
        end if;
        if not st.is_exception and not p_allow_back
           and (st.stage, st.sort) < (b.current_stage, b.current_sort) then
            raise exception 'Booking % is already at a later step (%); going back needs a manager', b.awb, b.current_status;
        end if;
        -- boxes moving separately: only the boxes that are not already further
        select count(*), count(distinct status_code) > 1 into v_total, v_split from public.booking_pieces where booking_id = b.id;
        v_moved := null;
        if v_split and not st.is_exception then
            select array_agg(bp.piece_no order by bp.piece_no) into v_moved
              from public.booking_pieces bp left join public.statuses s on s.code = bp.status_code
             where bp.booking_id = b.id and (s.code is null or s.is_exception or (s.stage, s.sort) <= (st.stage, st.sort));
            if v_moved is null then continue; end if;            -- every box is already further
            if cardinality(v_moved) >= v_total then v_moved := null; end if;
        end if;
        insert into public.tracking_events (booking_id, status_code, status, location, remark, event_at,
                                            created_by, created_by_name, branch_code, source, pieces)
        values (b.id, st.code, st.label, coalesce(p_location, p_branch),
                case when v_moved is null then p_remark
                     else 'Boxes ' || array_to_string(v_moved, ', ') || ' of ' || v_total || coalesce(' • ' || nullif(trim(p_remark), ''), '') end,
                coalesce(p_event_at, now()), p_user_id, p_user_name, p_branch, p_source, v_moved);
        if v_split then
            update public.booking_pieces set status_code = st.code, status = st.label, updated_at = now()
             where booking_id = b.id and (v_moved is null or piece_no = any(v_moved));
            perform public.booking_status_from_boxes(b.id);
        else
            update public.bookings set
                current_status_code = st.code,
                current_status      = st.label,
                current_stage       = case when st.is_exception then current_stage else st.stage end,
                current_sort        = case when st.is_exception then current_sort  else st.sort  end,
                updated_at          = now()
            where id = b.id;
            update public.booking_pieces set status_code = st.code, status = st.label, updated_at = now() where booking_id = b.id;
        end if;
        n := n + 1;
    end loop;
    return n;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.set_status_pieces(
    p_awb text, p_pieces integer[], p_code text, p_user_id uuid, p_user_name text, p_branch text,
    p_location text default null, p_remark text default null, p_allow_back boolean default false, p_source text default 'scan',
    p_event_at timestamptz default null
) returns jsonb
language plpgsql set search_path = public as $$
declare
    b public.bookings%rowtype; st public.statuses%rowtype; v_total integer; v_sel integer[];
    v_at timestamptz := coalesce(p_event_at, now());
begin
    select * into b from public.bookings where awb = upper(trim(p_awb)) for update;
    if not found then raise exception 'Booking % not found', p_awb; end if;
    select count(*) into v_total from public.booking_pieces where booking_id = b.id;
    select array_agg(distinct x order by x) into v_sel from unnest(coalesce(p_pieces, '{}')) x where x between 1 and greatest(v_total, 1);
    if v_sel is null or cardinality(v_sel) = 0 or cardinality(v_sel) >= v_total then
        perform public.set_status(array[b.awb], p_code, p_user_id, p_user_name, p_branch, p_location, p_remark, v_at, p_allow_back, p_source);
        return jsonb_build_object('awb', b.awb, 'boxes', v_total, 'updated', v_total);
    end if;
    select * into st from public.statuses where code = p_code and active;
    if not found then raise exception 'Unknown or inactive status: %', p_code; end if;
    if 'remark' = any(st.requires) and coalesce(trim(p_remark), '') = '' then
        raise exception 'Status "%" needs a remark', st.label;
    end if;
    -- going back is checked box by box
    if not st.is_exception and not p_allow_back and exists (
        select 1 from public.booking_pieces p join public.statuses s on s.code = p.status_code
         where p.booking_id = b.id and p.piece_no = any(v_sel) and not s.is_exception and (s.stage, s.sort) > (st.stage, st.sort)) then
        raise exception 'A box of % is already at a later step; going back needs a manager', b.awb;
    end if;
    insert into public.tracking_events (booking_id, status_code, status, location, remark, event_at,
                                        created_by, created_by_name, branch_code, source, pieces)
    values (b.id, st.code, st.label, coalesce(p_location, p_branch),
            'Boxes ' || array_to_string(v_sel, ', ') || ' of ' || v_total || coalesce(' • ' || nullif(trim(p_remark), ''), ''),
            v_at, p_user_id, p_user_name, p_branch, p_source, v_sel);
    update public.booking_pieces set status_code = st.code, status = st.label, updated_at = now()
     where booking_id = b.id and piece_no = any(v_sel);
    perform public.booking_status_from_boxes(b.id);
    return jsonb_build_object('awb', b.awb, 'boxes', v_total, 'updated', cardinality(v_sel), 'pieces', v_sel);
end;
$$;
revoke all on function public.set_status_pieces(text, integer[], text, uuid, text, text, text, text, boolean, text, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- updates saved before this: the boxes from the remark ("Boxes 1, 2 of 3 • …")
update public.tracking_events
   set pieces = string_to_array(regexp_replace(substring(remark from '^Boxes ([0-9, ]+) of [0-9]+'), '\s', '', 'g'), ',')::integer[]
 where pieces is null and remark ~ '^Boxes [0-9, ]+ of [0-9]+';

-- a box's delivery agent + docket, from those updates ("… • Delivery agent: Delhivery / 324804593")
update public.booking_pieces bp
   set delivery_agent = trim(split_part(m[1], ' / ', 1)), delivery_docket = nullif(trim(split_part(m[1], ' / ', 2)), '')
  from (select distinct on (e.booking_id, p) e.booking_id, p, regexp_match(e.remark, 'Delivery agent: ([^•]+)') m
          from public.tracking_events e, unnest(e.pieces) p
         where e.pieces is not null and e.status_code = 'ASSIGNED_DELIVERY_AGENT' and e.remark ~ 'Delivery agent: '
         order by e.booking_id, p, e.event_at desc) x
 where bp.booking_id = x.booking_id and bp.piece_no = x.p and bp.delivery_agent is null and x.m is not null;

-- shipments whose boxes already differ
select public.booking_status_from_boxes(booking_id)
  from public.booking_pieces group by booking_id having count(distinct status_code) > 1;
