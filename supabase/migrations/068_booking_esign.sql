-- 068: the shipper signs the booking Declaration online when they are not in the office.
-- Staff send a private link on WhatsApp (staff tap Send); the shipper opens it on the tracking site (track-alf /s/<token>),
-- reads the booking and the Declaration, types their name, signs with a finger and submits.
-- One row per link. A new link cancels the open one; signed rows are kept for ever (evidence).
-- "snapshot" is what the shipper was shown (boxes, weight, total, destination…); "snapshot_hash" lets the ERP see when
-- the booking was changed after signing. Only the server (service role) reads or writes this table.
create table if not exists public.booking_signatures (
    id            bigint generated always as identity primary key,
    booking_id    uuid not null references public.bookings(id) on delete cascade,
    awb           text not null,
    token         text not null unique,
    status        text not null default 'sent' check (status in ('sent', 'signed', 'cancelled')),
    method        text not null default 'whatsapp_link',   -- how we know it was the shipper (later: 'whatsapp_otp')
    phone         text,                                    -- the WhatsApp number the link was sent to
    snapshot      jsonb not null,
    snapshot_hash text not null,
    sent_by       text,
    sent_at       timestamptz not null default now(),
    expires_at    timestamptz not null,
    signed_at     timestamptz,
    signer_name   text,
    signature     text,                                    -- PNG data URL of the finger signature
    lang          text,
    ip            text,
    user_agent    text
);
create index if not exists booking_signatures_booking on public.booking_signatures(booking_id, sent_at desc);
create index if not exists booking_signatures_open on public.booking_signatures(status) where status = 'sent';
alter table public.booking_signatures enable row level security;
revoke all on public.booking_signatures from anon, authenticated;

-- a new link for a booking: the open one (if any) stops working
create or replace function public.esign_send(p_booking_id uuid, p_token text, p_phone text, p_snapshot jsonb, p_hash text,
                                             p_user_name text, p_days integer default 3)
returns jsonb language plpgsql set search_path to 'public' as $$
declare b public.bookings%rowtype; v_id bigint; v_exp timestamptz;
begin
    if p_token !~ '^[a-f0-9]{32}$' then raise exception 'Bad link code.'; end if;
    select * into b from public.bookings where id = p_booking_id for update;
    if not found then raise exception 'Shipment not found.'; end if;
    update public.booking_signatures set status = 'cancelled' where booking_id = b.id and status = 'sent';
    v_exp := now() + make_interval(days => greatest(1, least(coalesce(p_days, 3), 14)));
    insert into public.booking_signatures (booking_id, awb, token, phone, snapshot, snapshot_hash, sent_by, expires_at)
    values (b.id, b.awb, p_token, nullif(trim(p_phone), ''), p_snapshot, p_hash, p_user_name, v_exp)
    returning id into v_id;
    return jsonb_build_object('id', v_id, 'awb', b.awb, 'expires_at', v_exp);
end $$;

-- the shipper accepts: only an open, unexpired link, only once, only if the booking still matches what they were shown
create or replace function public.esign_accept(p_token text, p_hash text, p_name text, p_signature text, p_lang text,
                                               p_ip text, p_user_agent text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare s public.booking_signatures%rowtype;
begin
    select * into s from public.booking_signatures where token = p_token for update;
    if not found or s.status = 'cancelled' then raise exception 'ENDED'; end if;
    if s.status = 'signed' then raise exception 'SIGNED'; end if;
    if s.expires_at < now() then raise exception 'ENDED'; end if;
    if p_hash is distinct from s.snapshot_hash then raise exception 'CHANGED'; end if;
    if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'NAME'; end if;
    if coalesce(p_signature, '') !~ '^data:image/png;base64,' or length(p_signature) > 200000 then raise exception 'SIGNATURE'; end if;
    update public.booking_signatures
       set status = 'signed', signed_at = now(), signer_name = left(trim(p_name), 120), signature = p_signature,
           lang = left(p_lang, 8), ip = left(p_ip, 64), user_agent = left(p_user_agent, 300)
     where id = s.id;
    return jsonb_build_object('awb', s.awb, 'signed_at', now());
end $$;

revoke all on function public.esign_send(uuid, text, text, jsonb, text, text, integer) from public, anon, authenticated;
revoke all on function public.esign_accept(text, text, text, text, text, text, text) from public, anon, authenticated;
