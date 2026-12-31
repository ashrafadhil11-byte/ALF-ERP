-- 079: how each delivery / forwarding agent is tracked.
--   Our own couriers (SMSA, DHL, Aramex, Delhivery, Cargo Track, Al-Jazeera) are known by name in connectors.js.
--   Any other name waits here (method null) until a manager answers: 17TRACK, or updated by hand.
create table if not exists public.agent_tracking (
    key             text primary key,          -- the name in capitals, letters and digits only: "DP World" = DPWORLD
    name            text not null,             -- as it was typed first
    kind            text not null default 'delivery' check (kind in ('delivery', 'forwarding')),
    method          text check (method in ('17track', 'manual')),
    carrier_code    integer,                   -- 17TRACK's number for the courier (null = 17TRACK finds it)
    carrier_name    text,
    branch_code     text,                      -- where it was first used
    created_at      timestamptz not null default now(),
    created_by_name text,
    decided_at      timestamptz,
    decided_by_name text
);
alter table public.agent_tracking enable row level security;   -- no policies: the API only
revoke all on public.agent_tracking from public, anon, authenticated;

-- decided on 31 Dec 2026: DP World is on 17TRACK; the local delivery agents have no tracking page
insert into public.agent_tracking (key, name, kind, method, carrier_code, carrier_name, decided_at) values
    ('DPWORLD',   'DP World',   'delivery', '17track', 101302, 'DP WORLD', now()),
    ('RAGHU',     'Raghu',      'delivery', 'manual', null, null, now()),
    ('SHREE',     'Shree',      'delivery', 'manual', null, null, now()),
    ('RTCARGO',   'RT Cargo',   'delivery', 'manual', null, null, now()),
    ('SAIEXP',    'SAI EXP',    'delivery', 'manual', null, null, now()),
    ('SMCARGO',   'SM Cargo',   'delivery', 'manual', null, null, now()),
    ('SPDDIRECT', 'SPD Direct', 'delivery', 'manual', null, null, now())
on conflict (key) do nothing;
