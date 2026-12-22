-- 067 — Customer portal: sign in with WhatsApp ("reverse OTP").
--   The customer sends us a code from their own WhatsApp; Meta tells api/wa-hook.js who sent it, so nothing is paid to
--   send codes. The verified WhatsApp number is the account: what it may see is worked out on every request.
--   Only the server (service key) reads or calls anything here.

create table if not exists public.phone_verifications (
    ref          text primary key,             -- the public part of the message: VERIFY <ref> <code>
    purpose      text not null default 'portal_login' check (purpose in ('portal_login')),
    code_hash    text not null,
    secret_hash  text not null,                -- secret of the browser that asked: only that browser can collect the sign-in
    ip_hash      text,                         -- limits how many codes one visitor can ask for
    attempts     smallint not null default 0,  -- wrong codes; 5 lock it
    phone        text,                         -- WhatsApp number that sent the right code (digits, with country code)
    verified_at  timestamptz,
    claimed_at   timestamptz,
    expires_at   timestamptz not null,
    created_at   timestamptz not null default now()
);
create index if not exists phone_verifications_ip_idx on public.phone_verifications (ip_hash, created_at);
alter table public.phone_verifications enable row level security;

create table if not exists public.portal_sessions (
    token_hash   text primary key,
    phone        text not null,
    expires_at   timestamptz not null,
    created_at   timestamptz not null default now()
);
alter table public.portal_sessions enable row level security;

-- a new code (10 minutes); at most 30 per internet address in 10 minutes (phones on one mobile network can share an address). Clears out old rows as it goes.
create or replace function public.portal_start(p_ref text, p_code_hash text, p_secret_hash text, p_ip_hash text)
returns timestamptz language plpgsql set search_path = public as $$
declare v_until timestamptz := now() + interval '10 minutes';
begin
    delete from public.phone_verifications where created_at < now() - interval '1 day';
    delete from public.portal_sessions where expires_at < now();
    if (select count(*) from public.phone_verifications where ip_hash = p_ip_hash and created_at > now() - interval '10 minutes') >= 30 then
        raise exception 'Too many sign-in attempts. Please wait 10 minutes and try again.';
    end if;
    insert into public.phone_verifications (ref, code_hash, secret_hash, ip_hash, expires_at)
    values (p_ref, p_code_hash, p_secret_hash, p_ip_hash, v_until);
    return v_until;
end $$;

-- the WhatsApp message arrived: ok | unknown | used | expired | locked | wrong
create or replace function public.portal_verify(p_ref text, p_code_hash text, p_phone text)
returns text language plpgsql set search_path = public as $$
declare v public.phone_verifications%rowtype;
begin
    select * into v from public.phone_verifications where ref = p_ref for update;
    if not found then return 'unknown'; end if;
    if v.verified_at is not null then return 'used'; end if;       -- Meta can deliver the same message twice
    if v.expires_at < now() then return 'expired'; end if;
    if v.attempts >= 5 then return 'locked'; end if;
    if v.code_hash <> p_code_hash then
        update public.phone_verifications set attempts = attempts + 1 where ref = p_ref;
        return 'wrong';
    end if;
    update public.phone_verifications set verified_at = now(), phone = p_phone where ref = p_ref;
    return 'ok';
end $$;

-- the browser that asked collects its sign-in, once: ok | pending | expired
create or replace function public.portal_claim(p_ref text, p_secret_hash text, p_token_hash text)
returns text language plpgsql set search_path = public as $$
declare v public.phone_verifications%rowtype;
begin
    select * into v from public.phone_verifications where ref = p_ref and secret_hash = p_secret_hash for update;
    if not found or v.claimed_at is not null then return 'expired'; end if;
    if v.verified_at is null then return case when v.expires_at < now() then 'expired' else 'pending' end; end if;
    if v.verified_at < now() - interval '10 minutes' then return 'expired'; end if;
    update public.phone_verifications set claimed_at = now() where ref = p_ref;
    insert into public.portal_sessions (token_hash, phone, expires_at) values (p_token_hash, v.phone, now() + interval '30 days');
    return 'ok';
end $$;

-- the ways a WhatsApp number may be saved: with the country code, or an Omani mobile without it
create or replace function public.portal_phone_keys(p_phone text)
returns text[] language sql immutable set search_path = public as $$
    select case when p_phone ~ '^968[79][0-9]{7}$' then array[p_phone, substr(p_phone, 4)] else array[p_phone] end
$$;

-- customer records of this number (their phone or their WhatsApp), the most recent first
create or replace function public.portal_customers(p_phone text)
returns setof public.customers language sql stable set search_path = public as $$
    select * from public.customers
     where merged_into is null
       and (phone_key = any (public.portal_phone_keys(p_phone)) or public.phone_key(whatsapp) = any (public.portal_phone_keys(p_phone)))
     order by last_booking_at desc nulls last, id
$$;

-- shipments this number SENT. A booking that names it as the sender's WhatsApp opens that booking only,
-- not everything else of that customer.
create or replace function public.portal_bookings(p_phone text)
returns setof public.bookings language sql stable set search_path = public as $$
    select * from public.bookings b
     where not coalesce(b.archived, false)
       and (b.customer_id in (select id from public.portal_customers(p_phone))
            or public.phone_key(b.shipper_whatsapp) = any (public.portal_phone_keys(p_phone)))
$$;

do $$ declare f text; begin
    foreach f in array array['portal_start(text,text,text,text)', 'portal_verify(text,text,text)', 'portal_claim(text,text,text)',
                             'portal_phone_keys(text)', 'portal_customers(text)', 'portal_bookings(text)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;
