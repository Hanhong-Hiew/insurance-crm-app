import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const require=createRequire(import.meta.url);
const tsContext={require,module:{exports:{}},process,console,setTimeout,clearTimeout,setInterval,clearInterval,performance,__filename:path.join(root,"node_modules/typescript/lib/typescript.js"),__dirname:path.join(root,"node_modules/typescript/lib")};
vm.runInNewContext(readFileSync(tsContext.__filename,"utf8"),tsContext);
const ts=tsContext.ts;
let lastRpc, rpcError, savedStatusMismatch=false, signedIn=true;
const supabase={auth:{getClaims:async()=>({data:signedIn?{claims:{sub:"user"}}:null})},rpc:async(name,args)=>{
  lastRpc={name,args};
  return {error:rpcError,data:rpcError?null:{id:args.p_billing_id,[args.p_kind==="payment"?"payment_status":"commission_status"]:savedStatusMismatch?"unpaid":args.p_status}};
}};
const compiled=ts.transpileModule(readFileSync(path.join(root,"app/protected/marine/actions.ts"),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const module={exports:{}};
new Function("require","module","exports",compiled)(id=>{
  if(id==="next/cache") return {revalidatePath:()=>{}};
  if(id==="@/lib/supabase/server") return {createClient:async()=>supabase};
  if(id==="@/lib/commission") return {};
  return require(id);
},module,module.exports);
const {setMarineBillingPaymentStatus:pay,setMarineCommissionStatus:commission}=module.exports;
function form(status,date="14/12/2026",kind="payment") {
  const f=new FormData();f.set("billing_id","bill");
  f.set(kind==="payment"?"payment_status":"commission_status",status);
  f.set(kind==="payment"?"paid_date":"commission_paid_date",date);return f;
}
for(const status of ["paid","partial","unpaid"]) {
  assert((await pay({},form(status))).success);
  assert.equal(lastRpc.args.p_status,status);
  assert.equal(lastRpc.args.p_paid_date,"2026-12-14");
}
assert((await pay({},form("paid","2026-12-14"))).success);
assert((await pay({},form("partial",""))).success);
for(const date of ["31/02/2026","2026-02-31"]) assert((await pay({},form("paid",date))).error);
assert((await pay({},form("paid",""))).error);
assert((await commission({},form("paid","14/12/2026","commission"))).success);
assert((await commission({},form("unpaid","","commission"))).success);
assert((await commission({},form("partial","","commission"))).error);
savedStatusMismatch=true;assert((await pay({},form("paid"))).error);savedStatusMismatch=false;
rpcError={code:"42501",message:"Permission denied"};assert.match((await pay({},form("paid"))).error,/Permission denied/);
rpcError={code:"PGRST202",message:"Missing function"};assert.match((await pay({},form("paid"))).error,/marine_payment_status_2026_12_14.sql/);rpcError=null;
signedIn=false;assert((await pay({},form("paid"))).error);signedIn=true;
const ui=readFileSync(path.join(root,"components/marine-billing-status-form.tsx"),"utf8");
assert(ui.includes("event.preventDefault()")&&ui.includes("startTransition(() => action(data))"));
assert(ui.includes("value={status}")&&!ui.includes("defaultValue={savedStatus"));
assert(ui.includes("router.refresh()")&&ui.includes("disabled={pending}"));
console.log("PASS: marine action Paid/Partial/Unpaid, dates, commission toggles, auth/permission/missing-update errors, controlled retained form");

if(!process.env.KOVER_PGLITE_MODULE) {console.log("Set KOVER_PGLITE_MODULE for transactional PostgreSQL tests.");process.exit(0);}
const {PGlite}=await import(process.env.KOVER_PGLITE_MODULE);
const db=new PGlite();await db.waitReady;
try {
  await db.exec(`create role anon; create role authenticated;
    create schema auth; create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
    create table policy_terms(id uuid primary key);create table commission_payees(id uuid primary key);`);
  const schema=readFileSync(path.join(root,"supabase/marine_open_cover_mvp_2026_08_24.sql"),"utf8");
  await db.exec(schema.slice(schema.indexOf("create table if not exists public.marine_open_covers")));
  const id="10000000-0000-0000-0000-000000000001";
  await db.query(`insert into policy_terms values($1);`,[id]);
  await db.query("insert into marine_open_covers(id,policy_term_id) values($1,$1)",[id]);
  await db.query("insert into marine_monthly_billings(id,open_cover_id,billing_month) values($1,$1,'2026-12-01')",[id]);
  await db.query("insert into marine_declarations(open_cover_id,monthly_billing_id,billing_month) values($1,$1,'2026-12-01')",[id]);
  await db.query("insert into marine_billing_commissions(billing_id,amount,unpaid_amount) values($1,50,50),($1,25,25)",[id]);
  const snapshot=async()=> (await db.query("select row_to_json(b) as data from marine_monthly_billings b")).rows;
  const before=await snapshot();
  const migration=readFileSync(path.join(root,"supabase/marine_payment_status_2026_12_14.sql"),"utf8");
  await db.exec(migration);await db.exec(migration);assert.deepEqual(await snapshot(),before);
  const save=(kind,status,date=null,bill=id)=>db.query("select kover_set_marine_billing_status($1,$2,$3,$4) as bill",[bill,kind,status,date]);
  const bill=async()=>(await snapshot())[0].data;
  await save("payment","paid","2026-12-14");assert.equal((await bill()).payment_status,"paid");
  assert.equal((await db.query("select billing_status from marine_declarations")).rows[0].billing_status,"paid");
  await save("payment","partial","2026-12-12");assert.equal((await bill()).payment_status,"partial");assert.equal((await bill()).paid_date,"2026-12-12");
  assert.equal((await db.query("select billing_status from marine_declarations")).rows[0].billing_status,"billed");
  await save("payment","unpaid");assert.equal((await bill()).paid_date,null);
  await assert.rejects(save("payment","paid"),/Paid date/);
  await assert.rejects(save("payment","paid","2026-12-14","10000000-0000-0000-0000-000000000002"),/not found/);
  await save("commission","paid","2026-12-14");assert.equal((await bill()).commission_status,"paid");
  assert((await db.query("select * from marine_billing_commissions")).rows.every(r=>r.status==="paid"&&Number(r.unpaid_amount)===0));
  await save("commission","unpaid");assert((await db.query("select * from marine_billing_commissions")).rows.every(r=>r.status==="unpaid"&&Number(r.unpaid_amount)===Number(r.amount)));
  await db.exec(`create function test_marine_failure() returns trigger language plpgsql as $$ begin raise exception 'Forced failure'; end $$;
    create trigger test_marine_failure before update on marine_declarations for each row execute function test_marine_failure();`);
  await assert.rejects(save("payment","paid","2026-12-14"),/Forced failure/);assert.equal((await bill()).payment_status,"unpaid");
  await db.exec("drop trigger test_marine_failure on marine_declarations; create trigger test_marine_failure before update on marine_monthly_billings for each row execute function test_marine_failure();");
  await assert.rejects(save("commission","paid","2026-12-14"),/Forced failure/);
  assert((await db.query("select * from marine_billing_commissions")).rows.every(r=>r.status==="unpaid"));
  await db.exec("drop trigger test_marine_failure on marine_monthly_billings;");
  // Exercise the same access policies as a signed-in app account.
  await db.exec("grant usage on schema public,auth to authenticated; grant select,update on marine_monthly_billings,marine_declarations,marine_billing_commissions to authenticated; set role authenticated;");
  await save("payment","paid","2026-12-14");assert.equal((await bill()).payment_status,"paid");
  await db.exec(`reset role;
    drop policy "authenticated manage marine_declarations" on marine_declarations;
    create policy read_only_marine_declarations on marine_declarations for select to authenticated using(true);
    set role authenticated;`);
  await assert.rejects(save("payment","unpaid"),/permission to update all declarations/);
  assert.equal((await bill()).payment_status,"paid");
  await db.exec("reset role");
  const noSplit="10000000-0000-0000-0000-000000000002";
  await db.query("insert into marine_monthly_billings(id,open_cover_id,billing_month) values($1,$2,'2026-11-01')",[noSplit,id]);
  await assert.rejects(save("commission","paid","2026-12-14",noSplit),/no commission rows/);
  await save("commission","unpaid",null,noSplit);
  await db.exec("select set_config('request.jwt.claim.sub','',false)");
  await assert.rejects(save("payment","paid","2026-12-14"),/logged in/);
  console.log("PASS: real PostgreSQL Paid/Partial/date persistence, premium/declaration sync, commission mark/undo, atomic rollback on both failure paths, RLS access, missing rows and non-mutating migration/rerun");
} finally {await db.close();}
