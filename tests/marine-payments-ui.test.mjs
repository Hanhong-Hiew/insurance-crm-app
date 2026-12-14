import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";
import vm from "node:vm";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const require=createRequire(import.meta.url);
const ctx={require,module:{exports:{}},process,console,setTimeout,clearTimeout,setInterval,clearInterval,performance,__filename:path.join(root,"node_modules/typescript/lib/typescript.js"),__dirname:path.join(root,"node_modules/typescript/lib")};
vm.runInNewContext(readFileSync(ctx.__filename,"utf8"),ctx);
const modules=[],ids=new Map();
const stubs={
  "next/navigation":"exports.useRouter=()=>window.testRouter;",
  "lucide-react":"exports.CalendarDays=()=>null;",
  "@/app/protected/marine/actions":`const save=async(_,data)=>{await new Promise(r=>setTimeout(r,80));if(window.failNext){window.failNext=false;return {error:'Permission denied',resultId:Date.now()};}window.saved.push(Object.fromEntries(data));return {success:'Saved',resultId:Date.now()};};exports.setMarineBillingPaymentStatus=save;exports.setMarineCommissionStatus=save;`,
};
function collect(request,parent=path.join(root,"index.js")) {
  const file=stubs[request]?request:request.startsWith("@/")?path.join(root,request.slice(2)+".tsx"):createRequire(parent).resolve(request);
  if(ids.has(file)) return ids.get(file);
  const id=modules.length;ids.set(file,id);modules.push(null);
  let source=stubs[request]??readFileSync(file,"utf8");
  if(file.endsWith(".tsx"))source=ctx.ts.transpileModule(source,{compilerOptions:{module:ctx.ts.ModuleKind.CommonJS,target:ctx.ts.ScriptTarget.ES2020,jsx:ctx.ts.JsxEmit.ReactJSX}}).outputText;
  const deps={};for(const match of source.matchAll(/require\(["']([^"']+)["']\)/g))deps[match[1]]=collect(match[1],file.startsWith("/")?file:parent);
  modules[id]=`[function(require,module,exports){${source}\n},${JSON.stringify(deps)}]`;return id;
}
const react=collect("react"),dom=collect("react-dom/client"),component=collect("@/components/marine-billing-status-form");
const script=`(()=>{const process={env:{NODE_ENV:'production'}};const modules=[${modules.join(",")}],cache={};function load(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};const [fn,deps]=modules[id];fn(name=>load(deps[name]),m,m.exports);return m.exports;}window.saved=[];window.testRouter={refresh:()=>{window.refreshes=(window.refreshes||0)+1;}};const React=load(${react}),root=load(${dom}).createRoot(document.getElementById('root')),Form=load(${component}).MarineBillingStatusForm;root.render(React.createElement('div',null,React.createElement(Form,{billingId:'bill-one',kind:'payment',savedStatus:'unpaid',savedDate:null}),React.createElement(Form,{billingId:'bill-two',kind:'commission',savedStatus:'unpaid',savedDate:null})));})();`;
const playwrightModule=process.env.KOVER_PLAYWRIGHT_MODULE;
if(!playwrightModule)throw Error("Set KOVER_PLAYWRIGHT_MODULE to Playwright's module path.");
const {chromium}=await import(playwrightModule);
const browser=await chromium.launch({headless:true,...(process.env.KOVER_BROWSER_EXECUTABLE?{executablePath:process.env.KOVER_BROWSER_EXECUTABLE}:{})});
try {
  const page=await browser.newPage();await page.setContent('<div id="root"></div>');await page.addScriptTag({content:script});
  const form=page.locator("form").nth(0),other=page.locator("form").nth(1);
  const status=form.locator("select"),date=form.locator('input[name="paid_date"]');
  await status.selectOption("paid");await date.fill("14/12/2026");await form.getByRole("button",{name:"Save",exact:true}).click();
  await form.getByText("Saved",{exact:true}).waitFor();assert.equal(await status.inputValue(),"paid");assert.equal(await date.inputValue(),"14/12/2026");
  assert.equal(await other.locator("select").inputValue(),"unpaid");
  await status.selectOption("partial");await date.fill("12/12/2026");await form.getByRole("button",{name:"Save",exact:true}).click();
  await page.waitForFunction(()=>window.saved.length===2);assert.equal(await status.inputValue(),"partial");assert.equal(await date.inputValue(),"12/12/2026");
  await page.evaluate(()=>{window.failNext=true;});await status.selectOption("paid");await date.fill("13/12/2026");await form.getByRole("button",{name:"Save",exact:true}).click();
  await form.getByText("Permission denied").waitFor();assert.equal(await status.inputValue(),"paid");assert.equal(await date.inputValue(),"13/12/2026");
  await other.locator("select").selectOption("paid");await other.locator('input[name="commission_paid_date"]').fill("14/12/2026");await other.getByRole("button",{name:"Save",exact:true}).click();
  await page.waitForFunction(()=>window.saved.length===3);assert.equal(await other.locator("select").inputValue(),"paid");
  assert(await page.evaluate(()=>window.refreshes>=3));
  console.log("PASS: real React/browser Paid and Partial stay selected after save; date edits survive success/error; commission form independent; refresh requested after confirmed success");
} finally {await browser.close();}
