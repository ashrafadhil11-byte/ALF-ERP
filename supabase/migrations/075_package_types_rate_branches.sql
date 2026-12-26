-- 075: package types the managers keep themselves; one rate for several branches; shipments counted by status.

-- 1. Package types (the list in New booking). Bookings keep the text they were saved with.
create table if not exists public.package_types (
    id              bigserial primary key,
    name            text not null check (btrim(name) <> ''),
    sort            int not null default 0,
    active          boolean not null default true,
    updated_at      timestamptz not null default now(),
    updated_by_name text
);
create unique index if not exists package_types_name on public.package_types (lower(btrim(name)));
alter table public.package_types enable row level security;
revoke all on public.package_types from anon, authenticated;
grant all on public.package_types to service_role;
grant usage, select on sequence public.package_types_id_seq to service_role;
insert into public.package_types (name, sort) values
    ('Parcel', 10), ('Document', 20), ('Air Freight', 30), ('Sea Freight', 40), ('Freight', 50)
on conflict do nothing;

-- 2. A rate applies to every branch in branch_codes; branch_code stays its first one.
alter table public.rate_cards    add column if not exists branch_codes text[];
alter table public.package_rates add column if not exists branch_codes text[];
alter table public.charge_items  add column if not exists branch_codes text[];
update public.rate_cards    set branch_codes = array[branch_code] where branch_codes is null;
update public.package_rates set branch_codes = array[branch_code] where branch_codes is null;
update public.charge_items  set branch_codes = array[branch_code] where branch_codes is null;
alter table public.rate_cards    alter column branch_codes set not null;
alter table public.package_rates alter column branch_codes set not null;
alter table public.charge_items  alter column branch_codes set not null;

create or replace function public.rate_branches() returns trigger
language plpgsql set search_path = public as $$
declare v_hit text;
begin
    if coalesce(cardinality(new.branch_codes), 0) = 0
       or (tg_op = 'UPDATE' and new.branch_codes = old.branch_codes and new.branch_code <> old.branch_code) then
        new.branch_codes := array[new.branch_code];
    end if;
    new.branch_code := new.branch_codes[1];
    if tg_table_name = 'package_rates' then return new; end if;
    -- two rates for the same thing at one branch: the booking form could not know which to use
    perform pg_advisory_xact_lock(hashtext('rate_branches:' || tg_table_name));
    if tg_table_name = 'rate_cards' then
        select string_agg(distinct b, ', ') into v_hit from rate_cards r, unnest(r.branch_codes) b
         where r.id <> new.id and b = any (new.branch_codes) and r.dest_country_code = new.dest_country_code
           and r.cargo_type_code = new.cargo_type_code and r.commodity = new.commodity;
    else
        select string_agg(distinct b, ', ') into v_hit from charge_items r, unnest(r.branch_codes) b
         where r.id <> new.id and b = any (new.branch_codes) and r.dest_country_code = new.dest_country_code
           and r.cargo_type_code = new.cargo_type_code and r.name = new.name;
    end if;
    if v_hit is not null then
        raise exception 'duplicate rate for %', v_hit using errcode = 'unique_violation';
    end if;
    return new;
end $$;
revoke execute on function public.rate_branches() from public, anon, authenticated;

drop trigger if exists rate_branches on public.rate_cards;
drop trigger if exists rate_branches on public.package_rates;
drop trigger if exists rate_branches on public.charge_items;
create trigger rate_branches before insert or update on public.rate_cards    for each row execute function public.rate_branches();
create trigger rate_branches before insert or update on public.package_rates for each row execute function public.rate_branches();
create trigger rate_branches before insert or update on public.charge_items  for each row execute function public.rate_branches();

-- 3. All Shipments by category: how many shipments have each status (held at or booked at the branch, like the list)
create or replace function public.shipment_status_counts(p_branch text default null)
returns table (code text, count bigint)
language sql stable set search_path = public as $$
    select current_status_code, count(*) from bookings
     where not archived and (p_branch is null or branch_code = p_branch or booked_branch = p_branch)
     group by 1;
$$;
revoke execute on function public.shipment_status_counts(text) from public, anon, authenticated;
grant execute on function public.shipment_status_counts(text) to service_role;
