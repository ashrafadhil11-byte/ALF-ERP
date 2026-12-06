-- 055: a status update for some boxes only keeps the date & time staff entered (it was always "now").
-- set_status_pieces gets p_event_at (last, default null = now), so the existing callers (transfers) keep working.

drop function if exists public.set_status_pieces(text, integer[], text, uuid, text, text, text, text, boolean, text);
create or replace function public.set_status_pieces(
    p_awb text, p_pieces integer[], p_code text, p_user_id uuid, p_user_name text, p_branch text,
    p_location text default null, p_remark text default null, p_allow_back boolean default false, p_source text default 'scan',
    p_event_at timestamptz default null
) returns jsonb
language plpgsql set search_path = public as $$
declare
    b public.bookings%rowtype; v_total integer; v_sel integer[]; v_keep jsonb; v_note text;
    v_at timestamptz := coalesce(p_event_at, now());
begin
    select * into b from public.bookings where awb = upper(trim(p_awb));
    if not found then raise exception 'Booking % not found', p_awb; end if;
    select count(*) into v_total from public.booking_pieces where booking_id = b.id;
    select array_agg(distinct x order by x) into v_sel from unnest(coalesce(p_pieces, '{}')) x where x between 1 and greatest(v_total, 1);
    if v_sel is null or cardinality(v_sel) = 0 or cardinality(v_sel) >= v_total then
        perform public.set_status(array[b.awb], p_code, p_user_id, p_user_name, p_branch, p_location, p_remark, v_at, p_allow_back, p_source);
        return jsonb_build_object('awb', b.awb, 'boxes', v_total, 'updated', v_total);
    end if;
    select jsonb_object_agg(piece_no, jsonb_build_object('c', status_code, 's', status)) into v_keep
      from public.booking_pieces where booking_id = b.id and not (piece_no = any(v_sel));
    v_note := 'Boxes ' || array_to_string(v_sel, ', ') || ' of ' || v_total;
    perform public.set_status(array[b.awb], p_code, p_user_id, p_user_name, p_branch, p_location,
                              v_note || coalesce(' • ' || nullif(trim(p_remark), ''), ''), v_at, p_allow_back, p_source);
    update public.booking_pieces bp set status_code = v_keep -> bp.piece_no::text ->> 'c', status = v_keep -> bp.piece_no::text ->> 's'
     where bp.booking_id = b.id and v_keep ? bp.piece_no::text;
    return jsonb_build_object('awb', b.awb, 'boxes', v_total, 'updated', cardinality(v_sel), 'pieces', v_sel);
end;
$$;
revoke all on function public.set_status_pieces(text, integer[], text, uuid, text, text, text, text, boolean, text, timestamptz) from public, anon, authenticated;
