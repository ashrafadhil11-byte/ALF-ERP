-- 054: branches may move money between their own accounts (when switched on), and opening balances for agents / suppliers.
--
-- * branches.money_moves (off by default, Branch Network): the branch may deposit its cash into its bank, withdraw,
--   move between its own banks or between cash and packing materials cash. branch_money_move() checks the setting
--   and records it like any transfer inside one location (never an expense, booked at once).
-- * Opening balance for an agent / supplier: what a branch already owed them before the ERP. Kept as a cost bill of
--   type 'opening' (no MAWB / shipment), booked Dr 3000 Owner's equity / Cr 2000 Accounts payable, so it adds to what
--   we owe them and is paid like any bill. One per agent, branch and currency; it can be changed until something is
--   paid on it (the old one is voided).

-- ---------- branch money moves ----------
alter table public.branches add column if not exists money_moves boolean not null default false;

create or replace function public.branch_money_move(p_branch text, p_from_account text, p_to_account text, p_amount numeric,
    p_reference text, p_notes text, p_date date, p_user_name text)
returns jsonb language plpgsql set search_path = public as $$
begin
    if p_branch is null or p_branch = public.main_office_code() then raise exception 'Main Office moves its money on the Main Office page.'; end if;
    if not coalesce((select money_moves from public.branches where branch_code = p_branch), false) then
        raise exception 'Moving money between its own accounts is not switched on for %.', p_branch; end if;
    return public.money_transfer(p_branch, p_from_account, p_branch, p_to_account, p_amount, p_reference, p_notes, p_date, p_user_name);
end $$;
revoke all on function public.branch_money_move(text, text, text, numeric, text, text, date, text) from public, anon, authenticated;

-- ---------- opening balances for agents / suppliers ----------
alter table public.cost_bills drop constraint if exists cost_bills_cost_type_check;
alter table public.cost_bills add constraint cost_bills_cost_type_check check (cost_type in ('freight', 'customs', 'trucking', 'handling', 'other', 'opening'));
alter table public.cost_bills drop constraint if exists cost_bills_check;
alter table public.cost_bills add constraint cost_bills_check check (consolidation_id is not null or booking_id is not null or split or cost_type = 'opening');
create unique index if not exists cost_bills_one_opening on public.cost_bills (supplier_id, branch_code, currency)
    where cost_type = 'opening' and status <> 'void';

create or replace function public.supplier_opening_set(p_supplier bigint, p_branch text, p_currency text, p_amount numeric,
    p_date date, p_notes text, p_user_name text)
returns jsonb language plpgsql set search_path = public as $$
declare v_name text; v_cur text; v_amt numeric := round(coalesce(p_amount, 0), 3); v_date date := coalesce(p_date, current_date);
        v_old public.cost_bills%rowtype; v_no text; v_id bigint; v_was numeric := 0;
begin
    select name into v_name from public.suppliers where id = p_supplier;
    if v_name is null then raise exception 'Choose the agent / supplier.'; end if;
    if not exists (select 1 from public.branches where branch_code = p_branch) then raise exception 'Choose the branch that owes it.'; end if;
    v_cur := upper(coalesce(nullif(trim(p_currency), ''), public.branch_currency(p_branch)));
    if v_amt < 0 then raise exception 'Enter what we owe them (0 or more).'; end if;
    if v_date > current_date then raise exception 'The date cannot be in the future.'; end if;
    perform pg_advisory_xact_lock(hashtext('supplier_opening:' || p_supplier || ':' || p_branch || ':' || v_cur));
    select * into v_old from public.cost_bills
     where supplier_id = p_supplier and branch_code = p_branch and currency = v_cur and cost_type = 'opening' and status <> 'void' for update;
    if found then
        if v_old.paid > 0 or exists (select 1 from public.supplier_payments where cost_bill_id = v_old.id and not void) then
            raise exception 'The opening balance % already has payments — it cannot be changed.', v_old.bill_no; end if;
        if v_old.amount = v_amt then raise exception 'The opening balance is already % %.', v_cur, v_amt; end if;
        v_was := v_old.amount;
        perform public.cost_bill_void(v_old.id, 'Opening balance changed to ' || v_amt, p_user_name);
    elsif v_amt = 0 then
        raise exception 'There is no opening balance to remove.';
    end if;
    if v_amt > 0 then
        v_no := public.next_doc_no(p_branch, 'CST');
        insert into public.cost_bills (bill_no, branch_code, supplier_id, cost_type, description, currency, amount, paid, status, bill_date, created_by_name, split)
        values (v_no, p_branch, p_supplier, 'opening', 'Opening balance' || coalesce(' · ' || nullif(trim(p_notes), ''), ''), v_cur, v_amt, 0, 'unpaid', v_date, p_user_name, false)
        returning id into v_id;
        perform public.post_journal(v_date, p_branch, v_cur, 'cost', v_id, v_no || ' · opening balance · ' || v_name, p_user_name, jsonb_build_array(
            jsonb_build_object('account', '3000', 'debit', v_amt), jsonb_build_object('account', '2000', 'credit', v_amt)));
    end if;
    return jsonb_build_object('id', v_id, 'bill_no', v_no, 'was', v_was, 'amount', v_amt, 'currency', v_cur);
end $$;
revoke all on function public.supplier_opening_set(bigint, text, text, numeric, date, text, text) from public, anon, authenticated;
