import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";

export async function runClientNameTests(db,root) {
  const rows=async table=>(await db.query(`select row_to_json(t) as data from ${table} t order by id`)).rows.map(r=>r.data);
  // Fixture fields present in production, omitted by the older minimal test schema.
  await db.exec(`alter table policy_terms add column if not exists insured_name_snapshot text;
    alter table clients add column if not exists updated_at timestamptz default '2020-01-01';
    alter table policy_terms add column if not exists updated_at timestamptz default '2020-01-01';
    update clients set client_name=E'  Siew   Woo\\tBing  ';
    update policy_terms set insured_name_snapshot=E'  Test   Abc\\nSdn Bhd  ';
    insert into clients(id,client_name) values('10000000-0000-0000-0000-000000000002',null);
    create function test_name_timestamp() returns trigger language plpgsql as $$ begin new.updated_at:=now(); return new; end $$;
    create trigger test_name_timestamp before update on clients for each row execute function test_name_timestamp();
    create trigger test_name_timestamp before update on policy_terms for each row execute function test_name_timestamp();
    alter table policy_terms enable always trigger test_name_timestamp;
    create trigger test_disabled_name_trigger before update on clients for each row execute function test_name_timestamp();
    alter table clients disable trigger test_disabled_name_trigger;
  `);
  const clients=await rows("clients"), terms=await rows("policy_terms");
  const history=await rows("policy_change_history");
  const statements=await rows("commission_payment_items");
  const migration=readFileSync(path.join(root,"supabase/uppercase_client_names_2026_12_07.sql"),"utf8");
  await db.exec(migration);
  const backup=(await db.query("select * from kover_private.client_name_backup_20261207 order by source_table,record_id")).rows;
  assert.equal(backup.length,clients.length+terms.length);
  for(const [table,before,field] of [["clients",clients,"client_name"],["policy_terms",terms,"insured_name_snapshot"]]) {
    const after=await rows(table);
    for(let i=0;i<before.length;i++) {
      for(const key of Object.keys(before[i])) if(key!==field) assert.deepEqual(after[i][key],before[i][key]);
      assert.equal(backup.find(b=>b.source_table===table&&b.record_id===before[i].id).original_name,before[i][field]);
      assert.equal(after[i][field],before[i][field]==null?null:before[i][field].replace(/\s+/g," ").trim().toUpperCase());
    }
  }
  assert.deepEqual(await rows("policy_change_history"),history);
  assert.deepEqual(await rows("commission_payment_items"),statements);
  assert.equal((await db.query("select tgenabled from pg_trigger where tgrelid='clients'::regclass and tgname='test_disabled_name_trigger'")).rows[0].tgenabled,"D");
  assert.equal((await db.query("select tgenabled from pg_trigger where tgrelid='policy_terms'::regclass and tgname='test_name_timestamp'")).rows[0].tgenabled,"A");
  await db.exec(migration);
  assert.deepEqual((await db.query("select * from kover_private.client_name_backup_20261207 order by source_table,record_id")).rows,backup);
  assert.equal((await db.query("select has_table_privilege('authenticated','kover_private.client_name_backup_20261207','select') as allowed")).rows[0].allowed,false);
  const created=(await db.query("insert into clients(client_name) values('  Test Abc Sdn Bhd  ') returning *")).rows[0];
  assert.equal(created.client_name,"TEST ABC SDN BHD");
  assert.equal((await db.query("select id from clients where client_name ilike '%test abc%'")).rows[0].id,created.id);
  assert.equal((await db.query("select client_name from clients where client_name ilike '%siew%'")).rows[0].client_name,"SIEW WOO BING");
  const copy=(await db.query("insert into policy_terms(insured_name_snapshot) values('test abc sdn bhd') returning *")).rows[0];
  assert.equal(copy.insured_name_snapshot,"TEST ABC SDN BHD");
  const duplicate=(await db.query("insert into policy_terms(insured_name_snapshot) select insured_name_snapshot from policy_terms where id=$1 returning *",[copy.id])).rows[0];
  assert.equal(duplicate.insured_name_snapshot,"TEST ABC SDN BHD");
  await db.query("update policy_terms set insured_name_snapshot='  New  Insured Name ' where id=$1",[copy.id]);
  assert.equal((await db.query("select insured_name_snapshot from policy_terms where id=$1",[copy.id])).rows[0].insured_name_snapshot,"NEW INSURED NAME");
  await db.query("update clients set client_name='New Client Name' where id=$1",[clients[0].id]);
  const beforeUndo=await rows("policy_terms");
  await db.exec(readFileSync(path.join(root,"supabase/restore_client_names_2026_12_07.sql"),"utf8"));
  assert.equal((await db.query("select client_name from clients where id=$1",[clients[0].id])).rows[0].client_name,"NEW CLIENT NAME");
  const afterUndo=await rows("policy_terms");
  for(const original of terms) assert.equal(afterUndo.find(t=>t.id===original.id).insured_name_snapshot,original.insured_name_snapshot);
  for(let i=0;i<beforeUndo.length;i++) for(const key of Object.keys(beforeUndo[i])) if(key!=="insured_name_snapshot") assert.deepEqual(afterUndo[i][key],beforeUndo[i][key]);
  assert.deepEqual(await rows("commission_payment_items"),statements);
  console.log("PASS: private exact-name backup, uppercase/whitespace migration, all other fields/timestamps/history/statements preserved, reruns, create/edit/duplicate, lowercase search and guarded undo");
}
