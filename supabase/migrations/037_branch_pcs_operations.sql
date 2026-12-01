-- 037: branch computers (check-in without GPS on marked office PCs) · Operations staff (loads for all branches, PIN).

-- An office PC a manager marked as a branch computer. Only a SHA-256 hash of the key is stored (the key stays on the PC).
create table if not exists public.trusted_devices (
    id               bigserial primary key,
    token_hash       text not null unique,
    branch           text not null references public.branches(branch_code),
    name             text not null,
    created_by       uuid,
    created_by_name  text,
    created_at       timestamptz not null default now(),
    last_used_at     timestamptz,
    revoked_at       timestamptz
);
create index if not exists trusted_devices_branch_idx on public.trusted_devices (branch) where revoked_at is null;
alter table public.trusted_devices enable row level security;
revoke all on public.trusted_devices from anon, authenticated;

-- Operations staff: build, plan and export loads for every branch after unlocking with their own PIN.
alter table public.employees add column if not exists is_operations boolean not null default false;

-- AI connector (ChatGPT / Gemini / Claude → /api/mcp): OAuth apps, one-time sign-in codes, keys. Only hashes are stored.
create table if not exists public.mcp_clients (
    client_id      text primary key,
    client_name    text not null,
    redirect_uris  text[] not null,
    created_at     timestamptz not null default now()
);
create table if not exists public.mcp_codes (
    id              bigserial primary key,
    code_hash       text not null unique,
    client_id       text not null references public.mcp_clients(client_id) on delete cascade,
    redirect_uri    text not null,
    code_challenge  text not null,
    employee_id     uuid not null,
    expires_at      timestamptz not null,
    used_at         timestamptz
);
create table if not exists public.mcp_tokens (
    id               bigserial primary key,
    access_hash      text not null unique,
    refresh_hash     text not null unique,
    client_id        text not null references public.mcp_clients(client_id) on delete cascade,
    client_name      text,
    employee_id      uuid not null,
    access_expires   timestamptz not null,
    refresh_expires  timestamptz not null,
    created_at       timestamptz not null default now(),
    last_used_at     timestamptz,
    revoked_at       timestamptz
);
create index if not exists mcp_tokens_employee_idx on public.mcp_tokens (employee_id) where revoked_at is null;
alter table public.mcp_clients enable row level security;
alter table public.mcp_codes   enable row level security;
alter table public.mcp_tokens  enable row level security;
revoke all on public.mcp_clients, public.mcp_codes, public.mcp_tokens from anon, authenticated;
