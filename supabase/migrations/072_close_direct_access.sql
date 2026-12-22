-- 072: the browser never talks to the database: every request goes through the ERP's server (service role), which checks the
-- sign-in. Row security already refuses the public keys everything; this also takes away the rights behind it, so a
-- policy or a function added by mistake later still opens nothing.
do $$
declare f record;
begin
    for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
        execute format('grant execute on routine %s to service_role', f.sig);
        execute format('revoke execute on routine %s from public, anon, authenticated', f.sig);
    end loop;
end $$;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
