-- 056: "Notify me" on a shipment — each new status update on it goes to the bell (and phone / desktop alerts) of the
-- staff who asked. Read and written by the API only (service role), like the other tables.
--
-- * shipment_watchers: who wants to hear about which shipment.
-- * tracking_events.recorded_at: when an update was saved. event_at can be back-dated (the Date & time staff enter),
--   so the bell needs the save time to know what is new. Old rows stay empty (their event_at is used).

alter table public.tracking_events add column if not exists recorded_at timestamptz;
alter table public.tracking_events alter column recorded_at set default now();
create index if not exists tracking_events_recorded_idx on public.tracking_events (booking_id, recorded_at);

create table if not exists public.shipment_watchers (
    employee_id uuid not null references public.employees(id) on delete cascade,
    booking_id  uuid not null references public.bookings(id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (employee_id, booking_id)
);
create index if not exists shipment_watchers_booking_idx on public.shipment_watchers (booking_id);
alter table public.shipment_watchers enable row level security;
revoke all on public.shipment_watchers from anon, authenticated;
