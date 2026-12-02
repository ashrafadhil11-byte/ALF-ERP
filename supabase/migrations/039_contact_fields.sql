-- 039: each contact detail in its own column (for manifests and exports):
--   shipper phone / shipper WhatsApp / receiver phone / receiver WhatsApp / receiver state / receiver district / receiver ID.
-- shipper_phone, consignee_phone, receiver_whatsapp and shipper_id_no already exist.
alter table public.bookings add column if not exists shipper_whatsapp  text;
alter table public.bookings add column if not exists receiver_state    text;
alter table public.bookings add column if not exists receiver_district text;
alter table public.bookings add column if not exists receiver_id_no    text;   -- civil ID / passport / Aadhaar

-- filled automatically when left empty: from the Al-Farha Online order (raw) or the booking form's address parts
create or replace function public.bookings_fill_contacts() returns trigger
 language plpgsql set search_path = public as $$
declare
    v text;
    nz constant text := '^(0+|x|-|n/?a|null)?$';   -- "0", "X", "-", "NA" and empty mean nothing
begin
    if new.shipper_whatsapp is null then
        v := btrim(coalesce(new.raw->>'sender_whatsappno', new.raw->>'sender_whatsapp', ''));
        if v !~* nz then new.shipper_whatsapp := v; end if;
    end if;
    if new.receiver_whatsapp is null then
        v := btrim(coalesce(new.raw->>'receiver_whatsapp', new.raw->>'receiver_whatsappno', ''));
        if v !~* nz then new.receiver_whatsapp := v; end if;
    end if;
    if new.receiver_state is null then
        v := btrim(coalesce(nullif(new.receiver_parts->>'state', ''), new.raw->>'receiver_state', ''));
        if v !~* nz then new.receiver_state := initcap(v); end if;
    end if;
    if new.receiver_district is null then
        v := btrim(coalesce(nullif(new.receiver_parts->>'district', ''), new.raw->>'receiver_district', ''));
        if v !~* nz then new.receiver_district := initcap(v); end if;
    end if;
    if new.receiver_id_no is null then
        v := btrim(coalesce(nullif(new.receiver_parts->>'id_no', ''), new.raw->>'receiver_id', new.raw->>'receiver_idno', new.raw->>'receiver_civil_id', ''));
        if v !~* nz then new.receiver_id_no := v; end if;
    end if;
    return new;
end $$;

drop trigger if exists bookings_fill_contacts on public.bookings;
create trigger bookings_fill_contacts before insert or update of raw, receiver_parts, shipper_whatsapp, receiver_whatsapp, receiver_state, receiver_district, receiver_id_no
    on public.bookings for each row execute function public.bookings_fill_contacts();

-- existing shipments
update public.bookings set receiver_state = null
 where receiver_state is null and (raw is not null or receiver_parts is not null);
