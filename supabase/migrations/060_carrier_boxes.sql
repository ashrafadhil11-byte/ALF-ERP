-- 060: carrier updates per box (DHL sends a piece ID with each scan; one shipment's pieces can travel separately,
-- e.g. 0620407: 2 pieces held in Denver for fees, 1 piece routed via Canada).
--   * booking_pieces.carrier_piece_id: the carrier's ID for that box (DHL "JD014600012928995870").
--   * apply_carrier_events:
--       - an update may name the boxes it is for (p_events[].pieces = our box numbers; none = every box)
--       - it moves the boxes, not only the shipment; the shipment's status then comes from its boxes (059)
--       - a box only moves forward from its own furthest step (a box on hold keeps its hold until the carrier moves it on)
--       - scans the carrier posts late (up to 3 days before the last one we have) are no longer lost, and two scans at the
--         same minute are both kept (a scan is the same only when its time, words and boxes are the same)
--   * boxes left behind by the old carrier sync (it moved the shipment, not its boxes) are set to the shipment's status.

alter table public.booking_pieces add column if not exists carrier_piece_id text;

-- how far a box has got: its status, or (while it has a hold / failed attempt / return) the furthest step it reached
create or replace function public.box_progress(p_booking uuid, p_piece integer) returns integer
language sql stable set search_path = public as $$
    select coalesce(
        (select s.stage * 100000 + s.sort from public.booking_pieces p join public.statuses s on s.code = p.status_code
          where p.booking_id = p_booking and p.piece_no = p_piece and not s.is_exception),
        (select max(s.stage * 100000 + s.sort) from public.tracking_events t join public.statuses s on s.code = t.status_code
          where t.booking_id = p_booking and not s.is_exception and (t.pieces is null or p_piece = any(t.pieces))),
        0);
$$;
revoke all on function public.box_progress(uuid, integer) from public, anon, authenticated;

create or replace function public.apply_carrier_events(p_booking_id uuid, p_carrier text, p_events jsonb)
returns jsonb
language plpgsql set search_path = public as $$
declare
    b        public.bookings%rowtype;
    st       public.statuses%rowtype;
    ev       jsonb;
    v_at     timestamptz;
    v_base   timestamptz;
    v_last   timestamptz;
    v_tag    text := upper(p_carrier);
    v_desc   text;
    v_total  integer;
    v_pieces integer[];
    v_moved  integer[];
    added    int := 0;
    moved    int := 0;
begin
    select * into b from public.bookings where id = p_booking_id for update;
    if not found then raise exception 'Booking % not found', p_booking_id; end if;
    v_base := case when b.carrier is distinct from p_carrier then null else b.carrier_last_event_at end;
    v_last := v_base;
    select count(*) into v_total from public.booking_pieces where booking_id = b.id;

    for ev in
        select e from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) e
         where nullif(e->>'at', '') is not null
         order by (e->>'at')::timestamptz
    loop
        v_at := (ev->>'at')::timestamptz;
        continue when v_base is not null and v_at <= v_base - interval '3 days';
        v_desc := coalesce(nullif(ev->>'description', ''), 'Carrier update');

        -- the boxes this update is for (null = every box)
        v_pieces := null;
        if jsonb_typeof(ev->'pieces') = 'array' and v_total > 1 then
            select array_agg(distinct x order by x) into v_pieces
              from (select (j #>> '{}')::integer x from jsonb_array_elements(ev->'pieces') j where (j #>> '{}') ~ '^[0-9]+$') q
             where x between 1 and v_total;
            if v_pieces is not null and cardinality(v_pieces) >= v_total then v_pieces := null; end if;
        end if;

        continue when exists (
            select 1 from public.tracking_events t
             where t.booking_id = b.id and t.source = 'carrier_api' and t.event_at = v_at
               and t.remark like '%' || v_tag || '%'
               and (t.status = v_desc or left(coalesce(t.remark, ''), length(v_desc)) = v_desc)
               and (t.pieces is null or v_pieces is null or t.pieces && v_pieces));

        st := null;
        if nullif(ev->>'code', '') is not null then
            select * into st from public.statuses where code = ev->>'code' and active;
        end if;

        -- the boxes it moves: holds etc. always; otherwise only boxes it takes further than they already got
        v_moved := null;
        if st.code is not null then
            if v_total = 0 then
                if st.is_exception or (st.stage, st.sort) > (b.current_stage, b.current_sort) then v_moved := '{0}'; end if;
            else
                select array_agg(p.piece_no order by p.piece_no) into v_moved
                  from public.booking_pieces p
                 where p.booking_id = b.id and (v_pieces is null or p.piece_no = any(v_pieces))
                   and (st.is_exception or st.stage * 100000 + st.sort > public.box_progress(b.id, p.piece_no));
            end if;
        end if;

        if v_moved is not null then
            insert into public.tracking_events (booking_id, status_code, status, location, remark, event_at, created_by_name, branch_code, source, pieces)
            values (b.id, st.code, st.label, ev->>'location',
                    concat_ws(' • ', nullif(ev->>'description', ''), nullif(ev->>'remark', ''), v_tag),
                    v_at, 'Carrier sync', b.branch_code, 'carrier_api',
                    case when v_total = 0 or cardinality(v_moved) >= v_total then null else v_moved end);
            if v_total = 0 then
                update public.bookings set
                    current_status_code = st.code,
                    current_status      = st.label,
                    current_stage       = case when st.is_exception then current_stage else st.stage end,
                    current_sort        = case when st.is_exception then current_sort  else st.sort  end
                 where id = b.id;
            else
                update public.booking_pieces set status_code = st.code, status = st.label, updated_at = v_at
                 where booking_id = b.id and piece_no = any(v_moved);
                perform public.booking_status_from_boxes(b.id);
            end if;
            select * into b from public.bookings where id = b.id;
            moved := moved + 1;
        else
            insert into public.tracking_events (booking_id, status_code, status, location, remark, event_at, created_by_name, branch_code, source, pieces)
            values (b.id, null, v_desc, ev->>'location',
                    concat_ws(' • ', nullif(ev->>'remark', ''), v_tag),
                    v_at, 'Carrier sync', b.branch_code, 'carrier_api', v_pieces);
        end if;
        added := added + 1;
        v_last := greatest(coalesce(v_last, v_at), v_at);
    end loop;

    update public.bookings set
        carrier = p_carrier,
        carrier_synced_at = now(),
        carrier_last_event_at = v_last,
        carrier_error = null,
        updated_at = case when added > 0 then now() else updated_at end
     where id = b.id;

    return jsonb_build_object('added', added, 'moved', moved, 'status', b.current_status);
end;
$$;
revoke all on function public.apply_carrier_events(uuid, text, jsonb) from public, anon, authenticated;

-- boxes the old carrier sync left behind: every box at one status, the shipment at another -> the shipment's status
update public.booking_pieces p
   set status_code = b.current_status_code, status = b.current_status
  from public.bookings b
 where p.booking_id = b.id and b.current_status_code is not null and p.status_code is distinct from b.current_status_code
   and (select count(distinct status_code) from public.booking_pieces q where q.booking_id = b.id) = 1;
