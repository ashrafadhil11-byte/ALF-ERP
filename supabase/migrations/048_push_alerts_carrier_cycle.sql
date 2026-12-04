-- 048: phone / desktop alerts (Web Push) and the 15-minute carrier cycle.
--
-- push_subscriptions: one row per device that turned alerts on (the browser's endpoint and keys). Only the server
-- (service role) reads or writes it. employees.push_sent_at: up to when this person has been alerted.
-- Every 2 minutes pg_cron → pg_net → /api/push sends what is new in each person's bell (api/_lib/push.js).
--
-- Carrier updates: the 15-minute job (006) now calls /api/carrier-sync?only=carriers, so it only syncs carriers;
-- the morning reports and birthday notes stay on the daily 6 am Vercel run.
--
-- Both jobs need two secrets in Supabase Dashboard → Project Settings → Vault:
--     erp_base_url   the ERP address, e.g. https://<your-erp>.vercel.app
--     cron_secret    the same value as CRON_SECRET in Vercel
-- Until both exist the jobs run but do nothing.

create table if not exists public.push_subscriptions (
    id           bigint generated always as identity primary key,
    employee_id  uuid not null references public.employees(id) on delete cascade,
    endpoint     text not null unique,
    p256dh       text not null,
    auth         text not null,
    user_agent   text,
    created_at   timestamptz not null default now(),
    last_seen_at timestamptz not null default now()
);
create index if not exists push_subscriptions_employee_idx on public.push_subscriptions (employee_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

alter table public.employees add column if not exists push_sent_at timestamptz;

-- one helper for both jobs: GET <erp_base_url><path> with the cron secret
create or replace function public.call_erp(p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
    select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'erp_base_url' limit 1;
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret'  limit 1;
    if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then return; end if;
    perform net.http_get(url := rtrim(v_url, '/') || p_path,
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret), timeout_milliseconds := 60000);
end $$;
revoke all on function public.call_erp(text) from public, anon, authenticated;

create or replace function public.trigger_carrier_sync()
returns void language sql security definer set search_path = public as $$ select public.call_erp('/api/carrier-sync?only=carriers') $$;
revoke all on function public.trigger_carrier_sync() from public, anon, authenticated;

create or replace function public.trigger_push()
returns void language sql security definer set search_path = public as $$ select public.call_erp('/api/push') $$;
revoke all on function public.trigger_push() from public, anon, authenticated;

select cron.schedule('push-alerts-every-2-min', '*/2 * * * *', 'select public.trigger_push()');
