-- 073: booking a shipment with a courier (SMSA first) from the ERP.
-- One row per attempt. The row is saved BEFORE the courier is called, and only one attempt per shipment can be open, so a
-- double tap or a second person can never book twice. 'unknown' = the courier did not answer: it stays closed until a
-- manager says what really happened. Test bookings (the courier's test system) never touch the shipment or the accounts.
create table if not exists public.courier_bookings (
    id              bigint generated always as identity primary key,
    booking_id      uuid not null references public.bookings (id) on delete cascade,
    courier         text not null,                       -- connector id: smsa, dhl, aramex
    test            boolean not null default false,
    status          text not null default 'pending' check (status in ('pending', 'unknown', 'booked', 'failed', 'cancelled')),
    courier_awb     text,
    pieces          jsonb not null default '[]',         -- the courier's own number of each box
    labels          jsonb not null default '[]',         -- [{ awb, pdf (base64) }]
    details         jsonb not null default '{}',         -- what was sent: receiver, weight, contents, value
    currency        text,
    cost            numeric(14,3) check (cost is null or cost > 0),
    cost_bill_id    bigint references public.cost_bills (id),
    error           text,
    cancel_reason   text,
    created_at      timestamptz not null default now(),
    created_by_name text,
    updated_at      timestamptz not null default now(),
    updated_by_name text
);
create unique index if not exists courier_bookings_one_open on public.courier_bookings (booking_id, test) where status in ('pending', 'unknown', 'booked');
create index if not exists courier_bookings_booking on public.courier_bookings (booking_id, id desc);
alter table public.courier_bookings enable row level security;      -- no policies: the API only
revoke all on public.courier_bookings from anon, authenticated;

-- The courier said yes: keep its number and labels, and (not for a test) put the docket on the shipment so it is tracked.
create or replace function public.courier_booking_done(p_id bigint, p_awb text, p_pieces jsonb, p_labels jsonb, p_agent text, p_user_name text)
returns void language plpgsql set search_path = public as $$
declare c public.courier_bookings%rowtype;
begin
    if coalesce(trim(p_awb), '') = '' then raise exception 'The courier''s AWB number is missing.'; end if;
    select * into c from public.courier_bookings where id = p_id for update;
    if not found then raise exception 'Courier booking not found.'; end if;
    if c.status not in ('pending', 'unknown') then raise exception 'This courier booking is already %.', c.status; end if;
    update public.courier_bookings set status = 'booked', courier_awb = trim(p_awb), pieces = coalesce(p_pieces, '[]'), labels = coalesce(p_labels, '[]'),
           error = null, updated_at = now(), updated_by_name = p_user_name where id = p_id;
    if not c.test then
        update public.bookings set fwd_agent = p_agent, fwd_docket = trim(p_awb), carrier_error = null, updated_at = now() where id = c.booking_id;
    end if;
end;
$$;

-- What the courier charges: a bill on credit to that courier, for this shipment. Once per courier booking.
create or replace function public.courier_booking_cost(p_id bigint, p_supplier_id bigint, p_amount numeric, p_user_name text)
returns jsonb language plpgsql set search_path = public as $$
declare c public.courier_bookings%rowtype; v_branch text; v jsonb;
begin
    select * into c from public.courier_bookings where id = p_id for update;
    if not found then raise exception 'Courier booking not found.'; end if;
    if c.test then raise exception 'A test booking has no cost.'; end if;
    if c.status <> 'booked' then raise exception 'This courier booking is not confirmed.'; end if;
    if c.cost_bill_id is not null then raise exception 'The cost is already recorded.'; end if;
    if p_supplier_id is null then raise exception 'Add this courier under Suppliers & agents first.'; end if;
    select branch_code into v_branch from public.bookings where id = c.booking_id;
    v := public.cost_bill_create(v_branch, p_supplier_id, null, c.booking_id, 'freight', 'Courier booking ' || c.courier_awb,
                                 public.branch_currency(v_branch), p_amount, 'credit', c.courier_awb, current_date, p_user_name);
    update public.courier_bookings set cost = round(p_amount, 3), currency = public.branch_currency(v_branch), cost_bill_id = (v->>'id')::bigint, updated_at = now() where id = p_id;
    return v;
end;
$$;

-- Cancelled with the courier: the docket comes off the shipment and an unpaid bill is voided. A bill with a payment stays.
create or replace function public.courier_booking_cancel(p_id bigint, p_reason text, p_user_name text)
returns jsonb language plpgsql set search_path = public as $$
declare c public.courier_bookings%rowtype; v_bill public.cost_bills%rowtype; v_kept text;
begin
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for cancelling.'; end if;
    select * into c from public.courier_bookings where id = p_id for update;
    if not found then raise exception 'Courier booking not found.'; end if;
    if c.status <> 'booked' then raise exception 'Only a confirmed courier booking can be cancelled.'; end if;
    update public.courier_bookings set status = 'cancelled', cancel_reason = trim(p_reason), updated_at = now(), updated_by_name = p_user_name where id = p_id;
    if not c.test then
        update public.bookings set fwd_agent = null, fwd_docket = null, carrier_error = null, updated_at = now()
         where id = c.booking_id and fwd_docket = c.courier_awb;
    end if;
    if c.cost_bill_id is not null then
        select * into v_bill from public.cost_bills where id = c.cost_bill_id;
        if v_bill.status <> 'void' then
            if exists (select 1 from public.supplier_payments where cost_bill_id = c.cost_bill_id and not void) then v_kept := v_bill.bill_no;
            else perform public.cost_bill_void(c.cost_bill_id, 'Courier booking ' || c.courier_awb || ' cancelled: ' || trim(p_reason), p_user_name);
            end if;
        end if;
    end if;
    return jsonb_build_object('bill_kept', v_kept);
end;
$$;
revoke all on function public.courier_booking_done(bigint, text, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.courier_booking_cost(bigint, bigint, numeric, text) from public, anon, authenticated;
revoke all on function public.courier_booking_cancel(bigint, text, text) from public, anon, authenticated;
grant all on public.courier_bookings to service_role;
grant execute on function public.courier_booking_done(bigint, text, jsonb, jsonb, text, text), public.courier_booking_cost(bigint, bigint, numeric, text), public.courier_booking_cancel(bigint, text, text) to service_role;
