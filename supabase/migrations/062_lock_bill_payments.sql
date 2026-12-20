-- 062: paying a bill and splitting an agent bill write money entries with no sign-in check of their own.
-- Only the server (service role) calls them, after the Main Office PIN; nobody else may.
revoke all on function public.bill_pay_from(text, bigint, numeric, text, text, text, text) from public, anon, authenticated;
revoke all on function public.cost_bill_split(bigint, bigint, text, text, text, date, jsonb, text) from public, anon, authenticated;
