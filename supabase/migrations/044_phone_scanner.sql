-- 044: the phone as a wireless barcode scanner for the computer.
--
-- * scan_pairs: a computer page that waits for a phone ("Use phone as scanner"). Same login on both.
--   The computer keeps desktop_seen_at fresh while the page is open; the phone lists pairs seen in the
--   last ~30 s, joins one, and the pair ends when the page closes (closed_at) or after 8 hours.
-- * scan_relay: each code the phone reads. The computer pulls new rows (~1 s), runs its normal checks,
--   and writes back ok / msg so the phone can beep green or buzz red with the reason.
-- Only the API (service role) touches these tables.

create table if not exists public.scan_pairs (
    id               uuid primary key default gen_random_uuid(),
    user_id          uuid not null,
    branch_code      text,
    label            text not null,
    created_at       timestamptz not null default now(),
    expires_at       timestamptz not null default now() + interval '8 hours',
    desktop_seen_at  timestamptz not null default now(),
    phone_joined_at  timestamptz,
    phone_seen_at    timestamptz,
    closed_at        timestamptz
);
create index if not exists scan_pairs_user_open on public.scan_pairs (user_id) where closed_at is null;

create table if not exists public.scan_relay (
    id           bigserial primary key,
    pair_id      uuid not null references public.scan_pairs (id) on delete cascade,
    code         text not null check (length(code) between 1 and 200),
    created_at   timestamptz not null default now(),
    ok           boolean,
    msg          text,
    answered_at  timestamptz
);
create index if not exists scan_relay_pair on public.scan_relay (pair_id, id);

alter table public.scan_pairs enable row level security;
alter table public.scan_relay enable row level security;
revoke all on public.scan_pairs from anon, authenticated;
revoke all on public.scan_relay from anon, authenticated;
revoke all on sequence public.scan_relay_id_seq from anon, authenticated;
