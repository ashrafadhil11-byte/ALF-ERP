-- 057: the installed phone app stays signed in. After the password sign-in on a phone, staff set a 6-digit PIN; when the
-- sign-in ends, the PIN signs them in again on that phone (api/_routes/login.js, actions pin_setup / pin / pin_forget).
--
-- One row per phone. Read and written by the API only (service role).
-- * secret_hash: SHA-256 of the phone's own random secret (the phone keeps the secret; the database never has it)
-- * pin_hash:    scrypt of the PIN with its salt ("salt:hash")
-- * enc_refresh: the sign-in renewal token, encrypted with a key made from the phone's secret: a copy of the database
--                alone cannot sign anyone in
-- * 5 wrong PINs delete the row: the password is needed again on that phone

create table if not exists public.app_devices (
    id            uuid primary key default gen_random_uuid(),
    employee_id   uuid not null references public.employees(id) on delete cascade,
    secret_hash   text not null,
    pin_hash      text not null,
    enc_refresh   text not null,
    pin_failed    int  not null default 0,
    label         text,
    created_at    timestamptz not null default now(),
    last_used_at  timestamptz
);
create index if not exists app_devices_employee_idx on public.app_devices (employee_id);
alter table public.app_devices enable row level security;
revoke all on public.app_devices from anon, authenticated;
