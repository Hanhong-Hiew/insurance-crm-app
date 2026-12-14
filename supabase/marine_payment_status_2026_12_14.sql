-- Install only; existing bills, declarations and commissions are not rewritten.
begin;
create or replace function public.kover_set_marine_billing_status(
  p_billing_id uuid, p_kind text, p_status text, p_paid_date date default null
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare bill public.marine_monthly_billings; expected_rows integer; changed_rows integer;
begin
  if auth.uid() is null then raise exception 'You must be logged in.'; end if;
  if coalesce(p_kind,'') not in ('payment','commission') then raise exception 'Invalid marine payment type.'; end if;
  if coalesce(p_status,'') not in ('unpaid','partial','paid') or (p_kind='commission' and p_status='partial') then
    raise exception 'Payment status is invalid.';
  end if;
  if p_status='paid' and p_paid_date is null then raise exception 'Paid date is required.'; end if;
  select * into bill from public.marine_monthly_billings where id=p_billing_id for update;
  if not found then raise exception 'Monthly bill was not found or you do not have permission to update it.'; end if;
  if p_kind='payment' then
    update public.marine_monthly_billings
    set payment_status=p_status,paid_date=case when p_status='unpaid' then null else p_paid_date end
    where id=p_billing_id returning * into bill;
    if not found then raise exception 'Monthly bill could not be updated.'; end if;
    select count(*) into expected_rows from public.marine_declarations where monthly_billing_id=p_billing_id;
    update public.marine_declarations set billing_status=case when p_status='paid' then 'paid' else 'billed' end
    where monthly_billing_id=p_billing_id;
    get diagnostics changed_rows = row_count;
    if changed_rows <> expected_rows then raise exception 'You do not have permission to update all declarations for this bill.'; end if;
  else
    perform id from public.marine_billing_commissions where billing_id=p_billing_id order by id for update;
    get diagnostics expected_rows = row_count;
    if expected_rows=0 and p_status='paid' then raise exception 'This bill has no commission rows. Set its commission split before marking commission paid.'; end if;
    update public.marine_billing_commissions
    set status=p_status,paid_date=case when p_status='paid' then p_paid_date else null end,
      unpaid_amount=case when p_status='paid' then 0 else amount end
    where billing_id=p_billing_id;
    get diagnostics changed_rows = row_count;
    if changed_rows <> expected_rows then raise exception 'You do not have permission to update all commission rows for this bill.'; end if;
    update public.marine_monthly_billings
    set commission_status=p_status,commission_paid_date=case when p_status='paid' then p_paid_date else null end
    where id=p_billing_id returning * into bill;
    if not found then raise exception 'Monthly bill could not be updated.'; end if;
  end if;
  return to_jsonb(bill);
end $$;
revoke all on function public.kover_set_marine_billing_status(uuid,text,text,date) from public,anon;
grant execute on function public.kover_set_marine_billing_status(uuid,text,text,date) to authenticated;
notify pgrst,'reload schema';
commit;
