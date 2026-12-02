-- 040: the carrier's first scans in our words.
--   "Collected by Carrier" (customers see "Arrived at Sorting Hub"): the forwarding carrier's first pick-up / first-seen scan.
--   It sits right after "Handed to Forwarding Agent" (stage 4, sort 430) and before "Departed Origin" (sort 440).
insert into public.statuses (code, label, customer_label, stage, sort, is_exception, notify_customer, requires, is_system, active)
values ('CARRIER_COLLECTED', 'Collected by Carrier', 'Arrived at Sorting Hub', 4, 435, false, false, '{}', true, true)
on conflict (code) do update set label = excluded.label, customer_label = excluded.customer_label, stage = excluded.stage, sort = excluded.sort;

-- carrier "booked / manifested" records already saved: "Record Created with <carrier>" (ERP only; no status code)
update public.tracking_events
   set status = regexp_replace(status, '^Booked with (.+?)( \(manifested\))?$', 'Record Created with \1')
 where source = 'carrier_api' and status_code is null and status ~ '^Booked with ';
