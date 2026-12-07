-- Run in the Supabase SQL Editor as the database owner.
-- Backs up ALL original names before updating either table. Statements are untouched.
begin;
lock table public.clients, public.policy_terms in access exclusive mode;

create schema if not exists kover_private;
revoke all on schema kover_private from public, anon, authenticated;
create table if not exists kover_private.client_name_backup_20261207 (
  source_table text not null,
  record_id uuid not null,
  original_name text,
  normalized_name text,
  backed_up_at timestamptz not null default now(),
  primary key (source_table,record_id)
);
alter table kover_private.client_name_backup_20261207 enable row level security;
revoke all on kover_private.client_name_backup_20261207 from public, anon, authenticated;

create or replace function public.kover_normalize_client_name(value text)
returns text language sql immutable strict set search_path=pg_catalog as $$
  select upper(btrim(regexp_replace(value,'[[:space:]]+',' ','g')));
$$;

insert into kover_private.client_name_backup_20261207(source_table,record_id,original_name,normalized_name)
select 'clients',id,client_name,public.kover_normalize_client_name(client_name) from public.clients
on conflict do nothing;
insert into kover_private.client_name_backup_20261207(source_table,record_id,original_name,normalized_name)
select 'policy_terms',id,insured_name_snapshot,public.kover_normalize_client_name(insured_name_snapshot) from public.policy_terms
on conflict do nothing;

-- Preserve timestamps and all other fields: pause user triggers only on these locked
-- tables during the one-time name update, then restore their exact enabled modes.
create temporary table kover_name_triggers on commit drop as
select tgrelid, tgname, tgenabled from pg_trigger
where tgrelid in ('public.clients'::regclass,'public.policy_terms'::regclass)
  and not tgisinternal and tgenabled <> 'D';
do $$ declare t record; begin
  for t in select * from kover_name_triggers loop
    execute format('alter table %s disable trigger %I',t.tgrelid::regclass,t.tgname);
  end loop;
end $$;

update public.clients set client_name=public.kover_normalize_client_name(client_name)
where client_name is distinct from public.kover_normalize_client_name(client_name);
update public.policy_terms set insured_name_snapshot=public.kover_normalize_client_name(insured_name_snapshot)
where insured_name_snapshot is distinct from public.kover_normalize_client_name(insured_name_snapshot);

do $$ declare t record; begin
  for t in select * from kover_name_triggers loop
    execute format('alter table %s enable %strigger %I',t.tgrelid::regclass,
      case t.tgenabled when 'A' then 'always ' when 'R' then 'replica ' else '' end,t.tgname);
  end loop;
end $$;

create or replace function public.kover_uppercase_names()
returns trigger language plpgsql set search_path=public as $$
begin
  if tg_table_name='clients' then
    new.client_name:=public.kover_normalize_client_name(new.client_name);
  else
    new.insured_name_snapshot:=public.kover_normalize_client_name(new.insured_name_snapshot);
  end if;
  return new;
end $$;
drop trigger if exists kover_uppercase_client_name on public.clients;
create trigger kover_uppercase_client_name before insert or update on public.clients
for each row execute function public.kover_uppercase_names();
drop trigger if exists kover_uppercase_insured_name on public.policy_terms;
create trigger kover_uppercase_insured_name before insert or update on public.policy_terms
for each row execute function public.kover_uppercase_names();
revoke all on function public.kover_uppercase_names() from public, anon, authenticated;
commit;

-- Backup counts (read-only). Original values stay protected from app users.
select source_table,count(*) as backed_up_names
from kover_private.client_name_backup_20261207 group by source_table;
