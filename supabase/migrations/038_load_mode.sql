-- 038: loads travel by Air, Sea or Road (chosen separately from the load type). Road loads can be a Truck.
alter table public.consolidations add column if not exists mode text;
update public.consolidations set mode = case when kind = 'container' then 'sea' else 'air' end where mode is null;
alter table public.consolidations alter column mode set default 'air';
alter table public.consolidations alter column mode set not null;
alter table public.consolidations drop constraint if exists consolidations_mode_check;
alter table public.consolidations add constraint consolidations_mode_check check (mode in ('air', 'sea', 'road'));

alter table public.consolidations drop constraint if exists consolidations_kind_check;
alter table public.consolidations add constraint consolidations_kind_check check (kind in ('mawb', 'bag', 'container', 'truck'));
