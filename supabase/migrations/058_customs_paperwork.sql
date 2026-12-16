-- 058: "Customs Paperwork Updated" (customers see "Customs paperwork updated").
--   DHL's note while a shipment is still moving: "Customs clearance status updated. Note - The Customs clearance process
--   may start while the shipment is in transit to the destination." It is not waiting at customs: it stays in the
--   In transit step (stage 5), right after "In Transit" (sort 510) and before "Arrived at Transit Hub" (sort 520).
--   Set by the carrier sync (api/_lib/integrations/connectors.js).
insert into public.statuses (code, label, customer_label, stage, sort, is_exception, notify_customer, requires, is_system, active)
values ('CUSTOMS_DOCS_UPDATED', 'Customs Paperwork Updated', 'Customs paperwork updated', 5, 515, false, false, '{}', true, true)
on conflict (code) do update set label = excluded.label, customer_label = excluded.customer_label, stage = excluded.stage, sort = excluded.sort;

-- the DHL notes already saved
update public.tracking_events
   set status_code = 'CUSTOMS_DOCS_UPDATED', status = 'Customs Paperwork Updated'
 where source = 'carrier_api'
   and status_code in ('IN_TRANSIT', 'IMPORT_CUSTOMS')
   and remark ilike 'Customs clearance status updated%';

-- shipments whose current status came from such a note
update public.bookings b
   set current_status_code = 'CUSTOMS_DOCS_UPDATED', current_status = 'Customs Paperwork Updated', current_stage = 5, current_sort = 515
 where b.current_status_code in ('IN_TRANSIT', 'IMPORT_CUSTOMS')
   and (select e.status_code from public.tracking_events e
         where e.booking_id = b.id and e.status_code is not null
         order by e.event_at desc, e.id desc limit 1) = 'CUSTOMS_DOCS_UPDATED';
