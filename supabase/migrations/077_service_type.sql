-- 077: service type (Door to Door, Door to Port, Express, Economy, Document) on bookings, and as one more choice on a freight rate card.
-- '*' = any service: every rate card made before this stays the normal price for all services. The names are kept in api/_lib/services.js.

alter table public.bookings   add column if not exists service_type text;
alter table public.rate_cards add column if not exists service_type text not null default '*';

drop index if exists public.rate_cards_key;
create unique index if not exists rate_cards_key on public.rate_cards (branch_code, dest_country_code, cargo_type_code, commodity, service_type);

-- as in 075, and the service type also tells two rate cards apart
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
           and r.cargo_type_code = new.cargo_type_code and r.commodity = new.commodity and r.service_type = new.service_type;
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
