-- 052: the bell — each notification is read when it is opened, and the list can be cleared.
--   notif_read        the ids of notifications this person opened (newest kept, at most 300)
--   notif_cleared_at  Clear all: nothing up to this moment is listed again
-- notif_seen_at (Mark all as read) stays as it was.
alter table public.employees add column if not exists notif_read jsonb not null default '[]'::jsonb;
alter table public.employees add column if not exists notif_cleared_at timestamptz;
