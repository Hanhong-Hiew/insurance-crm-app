-- Optional undo of the one-time uppercase update. Run only if you want original casing back.
-- Names edited since normalization are skipped rather than overwritten.
begin;
lock table public.clients, public.policy_terms in access exclusive mode;
create temporary table kover_restore_name_triggers on commit drop as
select tgrelid,tgname,tgenabled from pg_trigger
where tgrelid in ('public.clients'::regclass,'public.policy_terms'::regclass)
  and not tgisinternal and tgenabled <> 'D';
do $$ declare t record; begin
  for t in select * from kover_restore_name_triggers loop
    execute format('alter table %s disable trigger %I',t.tgrelid::regclass,t.tgname);
  end loop;
end $$;

update public.clients c set client_name=b.original_name
from kover_private.client_name_backup_20261207 b
where b.source_table='clients' and c.id=b.record_id
  and c.client_name is not distinct from b.normalized_name;
update public.policy_terms p set insured_name_snapshot=b.original_name
from kover_private.client_name_backup_20261207 b
where b.source_table='policy_terms' and p.id=b.record_id
  and p.insured_name_snapshot is not distinct from b.normalized_name;

do $$ declare t record; begin
  for t in select * from kover_restore_name_triggers loop
    execute format('alter table %s enable %strigger %I',t.tgrelid::regclass,
      case t.tgenabled when 'A' then 'always ' when 'R' then 'replica ' else '' end,t.tgname);
  end loop;
end $$;
commit;
-- Forward normalization remains installed: subsequent edits uppercase names again.
