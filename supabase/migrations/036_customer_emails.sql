-- 036: customer update emails.
--  * bookings.shipper_email — the sender's email typed at booking (also saved on the customer).
--  * customer_emails — one row per shipment and update emailed (awb + status code): the claim that stops a second
--    send, and the record of what went out (ok / error). Server-only (service key); no client access.

alter table public.bookings add column if not exists shipper_email text;

create table if not exists public.customer_emails (
    id        bigserial primary key,
    awb       text not null,
    code      text not null,
    to_email  text not null,
    sent_at   timestamptz not null default now(),
    ok        boolean,
    error     text,
    unique (awb, code)
);
create index if not exists customer_emails_sent_idx on public.customer_emails (sent_at desc);

alter table public.customer_emails enable row level security;
revoke all on public.customer_emails from anon, authenticated;
