-- Kover: extension-aware endorsement validation and reversible settlement.
-- Run after commission_adjustments_2026_11_12.sql. No existing data is rewritten.
begin;
alter table public.policy_endorsements add column if not exists extension_end_date date;

create or replace function public.kover_save_endorsement(p_term_id uuid,p_endorsement_id uuid,p_values jsonb,p_commission_decision text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare t public.policy_terms; e public.policy_endorsements; result_id uuid; gross_delta numeric; total_delta numeric; previous_gross numeric; previous_endorsement jsonb; effective_end date; status_only boolean;
begin
  if auth.uid() is null then raise exception 'You must be logged in.'; end if;
  select * into strict t from public.policy_terms where id=p_term_id for update;
  if coalesce(t.original_gross_premium,t.gross_premium) is null or coalesce(t.original_total_premium,t.total_premium) is null then
    raise exception 'Enter original Gross Premium and Total Payable before adding endorsements.';
  end if;
  if p_endorsement_id is not null then
    select * into strict e from public.policy_endorsements where id=p_endorsement_id and policy_term_id=p_term_id for update;
  end if;
  if p_endorsement_id is not null then previous_endorsement:=to_jsonb(e); end if;
  e:=jsonb_populate_record(e,p_values);
  status_only := p_endorsement_id is not null and (p_values - 'settlement_status') = '{}'::jsonb;
  if previous_endorsement->>'settlement_status'='settled'
    and (to_jsonb(e)-array['settlement_status','updated_at']) is distinct from (previous_endorsement-array['settlement_status','updated_at']) then
    raise exception 'This endorsement is settled. Reopen as Pending before editing.';
  end if;
  if coalesce(e.settlement_status,'pending') not in ('pending','settled') then raise exception 'Invalid settlement status.'; end if;
  -- A status-only transition does not touch premiums, commission rows or statement links.
  if status_only then
    update public.policy_endorsements set settlement_status=e.settlement_status,updated_at=now() where id=e.id;
    insert into public.policy_change_history(policy_term_id,field_name,old_value,new_value)
    values(p_term_id,'endorsement',previous_endorsement,jsonb_build_object('id',e.id,'values',p_values));
    return e.id;
  end if;
  if e.issue_date is null or e.effective_date is null or nullif(trim(e.description),'') is null or e.premium_change is null then
    raise exception 'Issue Date, Effective Date, Description and Premium Change are required.';
  end if;
  select greatest(t.expiry_date,max(extension_end_date),e.extension_end_date) into effective_end
    from public.policy_endorsements where policy_term_id=p_term_id and id is distinct from p_endorsement_id;
  if t.effective_date is null or effective_end is null then raise exception 'Set the policy start and end dates before adding an endorsement.'; end if;
  if e.extension_end_date is not null and e.extension_end_date < greatest(t.expiry_date,e.effective_date) then
    raise exception 'Extension End Date cannot be before the policy end or endorsement Effective Date.';
  end if;
  if e.effective_date < t.effective_date or e.effective_date > effective_end then raise exception 'Endorsement Effective Date must be inside the policy term, including extensions.'; end if;
  -- Do not shorten an extension past another existing endorsement.
  if exists(select 1 from public.policy_endorsements where policy_term_id=p_term_id
    and id is distinct from p_endorsement_id and effective_date>effective_end) then
    raise exception 'Another endorsement falls after this end date. Keep an extension that covers it.';
  end if;
  if coalesce(e.settlement_status,'pending') not in ('pending','settled') then raise exception 'Invalid settlement status.'; end if;
  e.net_amount:=coalesce(e.net_amount,round(e.premium_change+coalesce(e.service_tax_change,0),2));
  if p_endorsement_id is null then
    insert into public.policy_endorsements(policy_term_id,endorsement_number,issue_date,effective_date,description,premium_change,service_tax_change,net_amount,settlement_status,extension_end_date)
    values(p_term_id,e.endorsement_number,e.issue_date,e.effective_date,e.description,e.premium_change,e.service_tax_change,e.net_amount,coalesce(e.settlement_status,'pending'),e.extension_end_date)
    returning id into result_id;
  else
    update public.policy_endorsements set endorsement_number=e.endorsement_number,issue_date=e.issue_date,effective_date=e.effective_date,
      description=e.description,premium_change=e.premium_change,service_tax_change=e.service_tax_change,net_amount=e.net_amount,settlement_status=e.settlement_status,extension_end_date=e.extension_end_date,updated_at=now()
    where id=p_endorsement_id returning id into result_id;
  end if;
  select coalesce(sum(premium_change),0),coalesce(sum(net_amount),0) into gross_delta,total_delta
    from public.policy_endorsements where policy_term_id=p_term_id;
  previous_gross:=t.gross_premium;
  if coalesce(t.original_gross_premium,t.gross_premium,0)+gross_delta < 0 or coalesce(t.original_total_premium,t.total_premium,0)+total_delta < 0 then
    raise exception 'Endorsements cannot reduce the policy premium below zero.';
  end if;
  if previous_gross is distinct from coalesce(t.original_gross_premium,t.gross_premium,0)+gross_delta
    and exists(select 1 from public.commissions where policy_term_id=p_term_id and entry_kind is distinct from 'adjustment')
    and coalesce(p_commission_decision,'') not in ('update','keep') then
    raise exception 'Choose whether to update or keep commissions for this endorsement.';
  end if;
  update public.policy_terms set original_gross_premium=coalesce(t.original_gross_premium,t.gross_premium,0),
    original_total_premium=coalesce(t.original_total_premium,t.total_premium,0),
    gross_premium=coalesce(t.original_gross_premium,t.gross_premium,0)+gross_delta,
    total_premium=coalesce(t.original_total_premium,t.total_premium,0)+total_delta where id=p_term_id;
  insert into public.policy_change_history(policy_term_id,field_name,old_value,new_value)
  values(p_term_id,'endorsement',previous_endorsement,jsonb_build_object('id',result_id,'values',p_values));
  if p_commission_decision='update' and previous_gross is distinct from coalesce(t.original_gross_premium,t.gross_premium,0)+gross_delta then perform public.kover_recalculate_commissions(p_term_id); end if;
  perform public.kover_refresh_clawbacks(p_term_id);
  return result_id;
end $$;

revoke all on function public.kover_save_endorsement(uuid,uuid,jsonb,text) from public, anon;
grant execute on function public.kover_save_endorsement(uuid,uuid,jsonb,text) to authenticated;
commit;

