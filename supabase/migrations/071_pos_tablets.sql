-- 071: POS tablets. A tablet opens the POS link and shows a 6-digit code; the branch manager enters it in the ERP and the
-- tablet becomes that branch's till (no ERP account on it). Only the hash of a tablet's key is kept. The server reads and
-- writes these tables (api/_routes/pos.js); nobody else can.
create table if not exists public.pos_tablets (
    id uuid primary key default gen_random_uuid(),
    token_hash text not null unique,
    code text,                               -- waiting to be activated; cleared once used or expired
    code_expires_at timestamptz,
    branch_code text references public.branches(branch_code),
    name text,
    ip text,
    device text,                             -- shown to the manager before activating: "Android tablet · Chrome"
    place text,                              -- and roughly where: "Salalah, OM"
    activated_at timestamptz,
    activated_by text,
    last_seen_at timestamptz,
    removed_at timestamptz,
    created_at timestamptz not null default now()
);
create unique index if not exists pos_tablets_code on public.pos_tablets (code) where code is not null;
create index if not exists pos_tablets_branch on public.pos_tablets (branch_code) where branch_code is not null;
-- who can be picked under "Who is serving?" (no ERP account needed)
create table if not exists public.pos_staff (
    id bigint generated always as identity primary key,
    branch_code text not null references public.branches(branch_code),
    name text not null,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    created_by text
);
create unique index if not exists pos_staff_name on public.pos_staff (branch_code, lower(name)) where active;
alter table public.pos_tablets enable row level security;
alter table public.pos_staff enable row level security;
revoke all on public.pos_tablets, public.pos_staff from anon, authenticated;
