import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";

export async function runEndorsementExtensionTests(db, root) {
  const snapshot = async table => (await db.query(`select row_to_json(t) as row from ${table} t order by id`)).rows;
  const tables = ["policy_endorsements", "commissions", "commission_payment_batches", "commission_payment_items"];
  const before = await Promise.all(tables.map(snapshot));
  const sql = readFileSync(path.join(root,"supabase/endorsement_extensions_2026_12_07.sql"),"utf8");
  await db.exec(sql);
  await db.exec(sql);
  for (let i=0;i<tables.length;i++) {
    const after=await snapshot(tables[i]);
    for(let j=0;j<before[i].length;j++) for(const key of Object.keys(before[i][j].row))
      assert.deepEqual(after[j].row[key],before[i][j].row[key]);
  }
  const term="50000000-0000-0000-0000-000000000003";
  await db.query(`insert into policy_terms(id,policy_number,effective_date,expiry_date,gross_premium,total_premium)
    values($1,'23VKK0087027-02','2025-12-30','2026-12-29',1000,1090)`,[term]);
  await db.query(`insert into commissions(policy_term_id,payee_id,calculation_percent,amount,unpaid_amount,status,paid_date,payment_batch_id)
    select $1,payee_id,calculation_percent,amount,unpaid_amount,status,paid_date,payment_batch_id
    from commissions where policy_term_id='50000000-0000-0000-0000-000000000001' and entry_kind is distinct from 'adjustment'`,[term]);
  const save=async(id,values,decision="keep") => (await db.query(
    "select kover_save_endorsement($1,$2,$3::jsonb,$4) as id",[term,id,JSON.stringify(values),decision])).rows[0].id;
  const values={issue_date:"2026-12-20",effective_date:"2026-12-29",description:"Extension of time",premium_change:0,service_tax_change:0,net_amount:0,settlement_status:"pending",extension_end_date:"2027-01-13"};
  const extension=await save(null,values);
  const extra={...values,extension_end_date:null,description:"Additional endorsement",effective_date:"2026-12-30"};
  const added=await save(null,extra);
  await save(added,{...extra,effective_date:"2027-01-13"});
  await assert.rejects(save(null,{...extra,effective_date:"2027-01-14"}),/inside the policy term/);
  await assert.rejects(save(added,{...extra,effective_date:"2027-01-14"}),/inside the policy term/);
  await assert.rejects(save(null,{...extra,effective_date:"2025-12-29"}),/inside the policy term/);
  await assert.rejects(save(extension,{...values,extension_end_date:"2027-01-01"}),/Another endorsement/);
  await save(extension,{settlement_status:"settled"});
  const commissionBefore=await snapshot("commissions");
  const statementBefore=await snapshot("commission_payment_items");
  await assert.rejects(save(extension,{...values,description:"Locked change"}),/Reopen as Pending/);
  await save(extension,{settlement_status:"pending"},"update");
  await save(extension,{...values,description:"Edited without voiding",premium_change:10,net_amount:10},"keep");
  await save(extension,{settlement_status:"settled"},"update");
  assert.deepEqual(await snapshot("commissions"),commissionBefore);
  assert.deepEqual(await snapshot("commission_payment_items"),statementBefore);
  const saved=(await db.query("select * from policy_endorsements where id=$1",[extension])).rows[0];
  assert.equal(saved.settlement_status,"settled");
  assert.equal(saved.description,"Edited without voiding");
  assert.equal((await db.query("select expiry_date::text from policy_terms where id=$1",[term])).rows[0].expiry_date,"2026-12-29");
  assert((await db.query("select * from policy_change_history where policy_term_id=$1 and field_name='endorsement'",[term])).rows.length>=6);
  // A different policy's extension must not widen this policy's allowed dates.
  await assert.rejects(db.query("select kover_save_endorsement($1,null,$2::jsonb,'keep')",
    ["50000000-0000-0000-0000-000000000001",JSON.stringify({...extra,effective_date:"2027-01-01"})]),/inside the policy term/);
  console.log("PASS: 30/12/2026 and 13/01/2027 accepted; 14/01/2027 rejected on add/edit; settlement reopen/restore preserves commissions/statements and audits changes; migration preserves legacy data");
}
