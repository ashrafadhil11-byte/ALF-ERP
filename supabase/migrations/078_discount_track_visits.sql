-- 078 — Discount on an invoice's balance, and who opens the customer tracking site.
--  • Discount: any part of what is still due can be given as a discount, also long after a part payment. It is not
--    cash: Dr 5820 Discounts given / Cr 1100. Like points (025) it counts in invoices.paid, and invoices.discount says
--    how much of that was discount. Kept with who, when and why; it can be taken back; voiding the invoice reverses it.
--  • track_visits: visits to track-alf.vercel.app. No name, phone or internet address is kept; the visitor is a random
--    number. Staff are left out: staff_devices holds a one-way code of the devices the ERP was used on in the last day.

insert into public.accounts (code, name, type, is_system, active) values ('5820', 'Discounts given', 'expense', true, true)
on conflict (code) do nothing;

alter table public.journal_entries drop constraint if exists journal_entries_source_check;
alter table public.journal_entries add constraint journal_entries_source_check check (source in (
    'invoice', 'payment', 'expense', 'manual', 'closing', 'void', 'purchase', 'supplier_payment', 'stock', 'cost',
    'internal', 'transfer', 'loyalty', 'roundoff', 'opening', 'cartons', 'discount'));

alter table public.invoices add column if not exists discount numeric(14,3) not null default 0;

create table if not exists public.invoice_discounts (
    id bigint generated always as identity primary key,
    invoice_id bigint not null references public.invoices(id),
    branch_code text not null,
    currency text not null,
    amount numeric(14,3) not null check (amount > 0),
    reason text not null,
    created_at timestamptz not null default now(),
    created_by_name text,
    void boolean not null default false,
    void_reason text,
    voided_at timestamptz,
    voided_by_name text
);
create index if not exists invoice_discounts_invoice on public.invoice_discounts (invoice_id);
alter table public.invoice_discounts enable row level security;
revoke all on public.invoice_discounts from public, anon, authenticated;

-- p_amount null = everything still due
create or replace function public.invoice_discount(p_invoice_id bigint, p_amount numeric, p_reason text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare i public.invoices%rowtype; v_left numeric; v_amt numeric; v_id bigint;
begin
    if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the discount is given.'; end if;
    select * into i from public.invoices where id = p_invoice_id for update;
    if not found then raise exception 'Invoice not found.'; end if;
    if i.status = 'void' then raise exception 'Invoice % is void.', i.invoice_no; end if;
    v_left := round(i.total - i.paid, 3);
    if v_left <= 0 then raise exception '% has nothing left to pay.', i.invoice_no; end if;
    v_amt := round(coalesce(p_amount, v_left), 3);
    if v_amt <= 0 then raise exception 'Enter a discount above zero.'; end if;
    if v_amt > v_left then raise exception 'The discount is more than what is still due (% %).', i.currency, v_left; end if;
    insert into public.invoice_discounts (invoice_id, branch_code, currency, amount, reason, created_by_name)
    values (i.id, i.branch_code, i.currency, v_amt, left(trim(p_reason), 200), p_user_name) returning id into v_id;
    perform public.post_journal(current_date, i.branch_code, i.currency, 'discount', v_id, 'Discount on ' || i.invoice_no || ': ' || left(trim(p_reason), 200), p_user_name,
        jsonb_build_array(jsonb_build_object('account', '5820', 'debit', v_amt), jsonb_build_object('account', '1100', 'credit', v_amt)));
    update public.invoices set paid = paid + v_amt, discount = discount + v_amt,
        status = case when paid + v_amt >= total then 'paid' else 'partial' end where id = i.id;
    return jsonb_build_object('id', v_id, 'amount', v_amt, 'currency', i.currency, 'invoice_no', i.invoice_no, 'left', v_left - v_amt);
end $$;

-- money received now, and the rest given as a discount: both or neither
create or replace function public.payment_record_discount(p_invoice_id bigint, p_amount numeric, p_method text, p_reference text, p_user_name text, p_account text, p_reason text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare v_pay jsonb; v_left numeric; v_dis jsonb;
begin
    if p_invoice_id is null then raise exception 'A discount needs an invoice.'; end if;
    v_pay := public.payment_record(p_invoice_id => p_invoice_id, p_amount => p_amount, p_method => p_method, p_reference => p_reference,
                                   p_user_name => p_user_name, p_account => p_account);
    select round(total - paid, 3) into v_left from public.invoices where id = p_invoice_id;
    if v_left <= 0 then return v_pay; end if;
    v_dis := public.invoice_discount(p_invoice_id, null, p_reason, p_user_name);
    return v_pay || jsonb_build_object('discount', v_dis->'amount');
end $$;

create or replace function public.invoice_discount_void(p_id bigint, p_reason text, p_user_name text)
returns jsonb language plpgsql set search_path to 'public' as $$
declare d public.invoice_discounts%rowtype; i public.invoices%rowtype;
begin
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for taking the discount back.'; end if;
    select * into d from public.invoice_discounts where id = p_id;
    if not found then raise exception 'Discount not found.'; end if;
    select * into i from public.invoices where id = d.invoice_id for update;   -- the invoice first, as when giving one
    select * into d from public.invoice_discounts where id = p_id for update;
    if d.void then raise exception 'This discount was already taken back.'; end if;
    update public.invoice_discounts set void = true, void_reason = left(trim(p_reason), 200), voided_at = now(), voided_by_name = p_user_name where id = p_id;
    perform public.reverse_journal('discount', p_id, p_user_name, 'Discount taken back on ' || i.invoice_no || ': ' || left(trim(p_reason), 200));
    update public.invoices set paid = paid - d.amount, discount = discount - d.amount,
        status = case when paid - d.amount <= 0 then 'unpaid' when paid - d.amount >= total then 'paid' else 'partial' end
        where id = d.invoice_id and status <> 'void';
    return jsonb_build_object('invoice_no', i.invoice_no, 'amount', d.amount, 'currency', d.currency);
end $$;

-- an invoice that is voided takes its discounts back with it
create or replace function public.discount_on_invoice_void() returns trigger language plpgsql set search_path to 'public' as $$
declare d public.invoice_discounts%rowtype;
begin
    if new.status = 'void' and old.status <> 'void' then
        for d in select * from public.invoice_discounts where invoice_id = new.id and not void loop
            update public.invoice_discounts set void = true, void_reason = 'Void ' || new.invoice_no, voided_at = now(), voided_by_name = 'system' where id = d.id;
            perform public.reverse_journal('discount', d.id, 'system', 'Void ' || new.invoice_no || ': discount taken back');
        end loop;
    end if;
    return new;
end $$;
drop trigger if exists discount_on_invoice_void on public.invoices;
create trigger discount_on_invoice_void after update of status on public.invoices for each row execute function public.discount_on_invoice_void();

revoke all on function public.invoice_discount(bigint, numeric, text, text) from public, anon, authenticated;
revoke all on function public.payment_record_discount(bigint, numeric, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.invoice_discount_void(bigint, text, text) from public, anon, authenticated;
revoke all on function public.discount_on_invoice_void() from public, anon, authenticated;

-- ---------- the tracking site's visitors ----------
create table if not exists public.track_visits (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    last_at timestamptz not null default now(),
    looks integer not null default 1,
    visitor uuid not null,
    kind text not null check (kind in ('home', 'track', 'missing')),
    awb text,
    via text,
    lang text,
    device text,
    country text,
    staff boolean not null default false
);
create index if not exists track_visits_at on public.track_visits (at);
create index if not exists track_visits_visitor on public.track_visits (visitor, last_at);
alter table public.track_visits enable row level security;
revoke all on public.track_visits from public, anon, authenticated;

create table if not exists public.staff_devices (code text primary key, seen_at timestamptz not null default now());
alter table public.staff_devices enable row level security;
revoke all on public.staff_devices from public, anon, authenticated;

create or replace function public.staff_device_seen(p_code text) returns void language sql set search_path to 'public' as $$
    delete from public.staff_devices where seen_at < now() - interval '2 days';
    insert into public.staff_devices (code) values (p_code) on conflict (code) do update set seen_at = now();
$$;

-- the same visitor looking at the same thing again within half an hour is one visit
create or replace function public.track_visit_add(p_visitor uuid, p_kind text, p_awb text, p_via text, p_lang text, p_device text, p_country text, p_code text)
returns void language plpgsql set search_path to 'public' as $$
declare v_staff boolean := exists (select 1 from public.staff_devices where code = p_code and seen_at > now() - interval '1 day');
begin
    update public.track_visits set last_at = now(), looks = looks + 1, lang = coalesce(p_lang, lang), staff = staff or v_staff
     where id = (select id from public.track_visits where visitor = p_visitor and kind = p_kind and awb is not distinct from p_awb
                   and last_at > now() - interval '30 minutes' order by id desc limit 1);
    if not found then
        insert into public.track_visits (visitor, kind, awb, via, lang, device, country, staff)
        values (p_visitor, p_kind, p_awb, p_via, p_lang, p_device, p_country, v_staff);
    end if;
end $$;

-- everything the Tracking visitors page shows, in one call (days are Oman days; staff left out)
create or replace function public.track_visit_stats(p_from date, p_to date) returns jsonb language sql stable set search_path to 'public' as $$
    with a as (select v.*, (v.at at time zone 'Asia/Muscat') as local from public.track_visits v
               where v.at >= p_from::timestamp at time zone 'Asia/Muscat' and v.at < (p_to + 1)::timestamp at time zone 'Asia/Muscat'),
    v as (select * from a where not staff),
    one as (select visitor, (array_agg(device order by at desc))[1] device, (array_agg(country order by at desc))[1] country, (array_agg(lang order by at desc))[1] lang,
                   count(distinct local::date) days from v group by visitor),
    top as (select awb, count(*) visits, sum(looks) looks, count(distinct visitor) people, max(last_at) last_at from v where kind = 'track' and awb is not null
            group by awb order by count(*) desc, sum(looks) desc, max(last_at) desc limit 15)
    select jsonb_build_object(
        'visits', (select count(*) from v), 'people', (select count(*) from one), 'came_back', (select count(*) from one where days > 1),
        'shipments', (select count(distinct awb) from v where kind = 'track'), 'missing', (select count(*) from v where kind = 'missing'),
        'staff', (select count(*) from a where staff),
        'since', (select min(at) from public.track_visits),
        'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'visits', (select count(*) from v where local::date = d::date), 'people', (select count(distinct visitor) from v where local::date = d::date)) order by d), '[]')
                 from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d),
        'hours', (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'visits', (select count(*) from v where extract(hour from local) = h)) order by h), '[]') from generate_series(0, 23) h),
        'devices', (select coalesce(jsonb_agg(x order by x.n desc), '[]') from (select coalesce(device, '') k, count(*) n from one group by 1) x),
        'countries', (select coalesce(jsonb_agg(x order by x.n desc), '[]') from (select coalesce(country, '') k, count(*) n from one group by 1) x),
        'langs', (select coalesce(jsonb_agg(x order by x.n desc), '[]') from (select coalesce(lang, '') k, count(*) n from one group by 1) x),
        'via', (select coalesce(jsonb_agg(x order by x.n desc), '[]') from (select coalesce(via, '') k, count(*) n from v where kind = 'track' group by 1) x),
        'top', (select coalesce(jsonb_agg(jsonb_build_object('awb', t.awb, 'visits', t.visits, 'looks', t.looks, 'people', t.people, 'last_at', t.last_at,
                   'consignee', b.consignee, 'dest', concat_ws(', ', nullif(b.dest_city, ''), b.dest_country), 'status', b.current_status) order by t.visits desc, t.looks desc, t.last_at desc), '[]')
                from top t left join public.bookings b on b.awb = t.awb),
        'not_found', (select coalesce(jsonb_agg(x order by x.last_at desc), '[]') from (select awb, count(*) n, max(last_at) last_at from v where kind = 'missing' group by awb order by max(last_at) desc limit 12) x));
$$;
revoke all on function public.staff_device_seen(text) from public, anon, authenticated;
revoke all on function public.track_visit_add(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.track_visit_stats(date, date) from public, anon, authenticated;
