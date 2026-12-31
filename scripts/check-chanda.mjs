// Run with node --test scripts/check-chanda.mjs. All upstream calls are simulated.
import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync } from "node:crypto";
import handler from "../api/chanda.js";
import { editingEnabled, readBackup, money, matches, pageOf, totals, asText, rupees } from "../src/chanda/ledger.js";

test("expenses are rupee amounts, independent of the filtered list and page", () => {
  const names = Array(47).fill("ఉదాహరణ");
  const expenses = [2000,1230,210,2000].map((amount, i) => ({label:"వ్యయం " + (i+1),amount}));
  assert.deepEqual(totals(names,expenses),{collected:23500,spent:5440,balance:18060});
  assert.deepEqual(totals([...names,"నమూనా"],expenses),{collected:24000,spent:5440,balance:18560});
  assert.equal(rupees(totals([],expenses).balance),"−₹5,440");
  assert.equal(totals(names,[]).balance,23500);
  const copy = asText(names,expenses);
  assert.ok(copy.includes("4. వ్యయం 4 — ₹2,000"));
  assert.ok(copy.endsWith("మొత్తం ఖర్చులు — ₹5,440\nమిగులు — ₹18,060"));
});

const owner = "owner@example.invalid";
const project = "local-only-test";
const account = { localId:"user", email:owner, emailVerified:true, providerUserInfo:[{providerId:"google.com",email:owner}] };
const claims = {
  iss:"https://securetoken.google.com/" + project, aud:project, email:owner, email_verified:true,
  sub:account.localId, firebase:{sign_in_provider:"google.com"}, exp:Math.floor(Date.now()/1000)+900,
};
const mockHeader = (patch = {}) => "Bearer test." + Buffer.from(JSON.stringify({...claims,...patch})).toString("base64url") + ".test";

async function call(method, body, authorization, contentType = "application/json") {
  const response = {
    setHeader(){}, status(code){this.statusCode=code;return this;}, json(value){this.value=value;},
  };
  await handler({method, body, headers:{authorization,"content-type":contentType}},response);
  return {status:response.statusCode,...response.value};
}
test("backup reads only names and calculates amounts", () => {
  const html = '<script type="application/json" id="data">[["ఎ. పరీక్ష","Other text"]]</script>';
  assert.deepEqual(readBackup(html),["ఎ. పరీక్ష"]);
  assert.equal(money(21),"₹10,500");
  assert.deepEqual(matches(["ఎ. పరీక్ష","బి. ఉదాహరణ"],"2"),[{index:1,name:"బి. ఉదాహరణ"}]);
  assert.equal(matches(["ఎ. పరీక్ష","బి. ఉదాహరణ"],"పరీక్ష").length,1);
  assert.throws(()=>readBackup("<html>not a backup</html>"));
  assert.throws(()=>readBackup(html.replace("ఎ. పరీక్ష","A@bank")));
});

test("pages hold 20 matches, keep original serials and clamp after refresh", () => {
  for (const length of [0, 1, 19, 20, 21, 24, 40, 41, 1000]) {
    const results = matches(Array(length).fill("దీపం"), "");
    const first = pageOf(results, 1);
    assert.equal(first.count, Math.max(1, Math.ceil(length / 20)));
    assert.equal(first.rows.length, Math.min(20, length));
    const all = Array.from({length:first.count}, (_, i) => pageOf(results, i + 1).rows).flat();
    assert.deepEqual(all, results);
    assert.equal(pageOf(results, 99).page, first.count);
  }
  const names = [...Array(20).fill("పరీక్ష"), ...Array(21).fill("దీపం")];
  assert.deepEqual(pageOf(matches(names, "deepam"), 2).rows, [{name:"దీపం",index:40}]);
  assert.deepEqual(pageOf(matches(names, "24"), 1).rows, [{name:"దీపం",index:23}]);
});

test("English queries return the original Telugu text and serial numbers", () => {
  const list = ["ఎ. దీపం", "బి. దీపం", "కె. లక్ష్మి", "ఎం. చంద్రుడు"];
  const rows = query => matches(list, query).map(row => row.index + 1);
  assert.deepEqual(rows("DEEP"), [1, 2]);
  assert.deepEqual(rows("dipam"), [1, 2]);
  assert.deepEqual(matches(list, " b.  Deepam "), [{ name: list[1], index: 1 }]);
  assert.deepEqual(rows("B దీపం"), [2]);
  assert.deepEqual(rows("k laxmi"), [3]);
  assert.deepEqual(rows("Lakshmi"), [3]);
  assert.deepEqual(rows("m chandrudu"), [4]);
  for (const spelling of ["Vegam", "Vegum"]) {
    assert.deepEqual(matches(["వేగం"], spelling), [{name: "వేగం", index: 0}]);
  }
  const twoInitials = ["ఎ. బి. దీపం", "ఎ. సి. దీపం"];
  for (const spelling of ["A B Deepam", "A.B. Deepam", "abdeepam"]) {
    assert.deepEqual(matches(twoInitials, spelling), [{ name: twoInitials[0], index: 0 }]);
  }
  for (const spelling of ["stor", "store", "Store Peru", "StorePeru"]) {
    assert.equal(matches(["స్టోర్ పేరు"], spelling).length, 1);
  }
  for (const spelling of ["ayya", "aiah", "aiya"]) {
    assert.equal(matches(["అయ్య"], spelling).length, 1);
  }
  assert.deepEqual(rows("దీపం"), [1, 2]);
  assert.deepEqual(rows("2"), [2]);
  assert.deepEqual(rows("missing"), []);
  assert.deepEqual(rows(""), [1, 2, 3, 4]);
});

test(editingEnabled ? "Google owner writes, concurrent edits and one-time import" :
  "public reads remain available and writes are paused even for the Google owner", async t=>{
  const privateKey = generateKeyPairSync("ec",{namedCurve:"P-256"}).privateKey.export({type:"pkcs8",format:"pem"});
  process.env.VITE_FIREBASE_PROJECT_ID=project;
  process.env.VITE_FIREBASE_API_KEY="test";
  process.env.FIREBASE_SERVICE_ACCOUNT_BASE64=Buffer.from(JSON.stringify({
    project_id:project,client_email:"noreply@example.invalid",private_key:privateKey,
  })).toString("base64");
  let stored, patchCount=0, conflict=false, firebaseUser=account, invalid=false;
  const result = (status,body)=>({ok:status===200,status,json:async()=>body});
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url.startsWith("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=")){
      assert.ok(JSON.parse(options.body).idToken);
      return invalid ? result(400,{}) : result(200,{users:[firebaseUser]});
    }
    if(url==="https://oauth2.googleapis.com/token")return result(200,{access_token:"test"});
    assert.ok(url.startsWith("https://firestore.googleapis.com/v1/projects/local-only-test/databases/(default)/documents/chandaEvents/december-31-2026"));
    assert.equal(options.headers.Authorization,"Bearer test");
    if(options.method==="PATCH"){
      const params=new URL(url).searchParams;
      assert.deepEqual(params.getAll("updateMask.fieldPaths"),["names"]);
      if(!stored)assert.equal(params.get("currentDocument.exists"),"false");
      else assert.equal(params.get("currentDocument.updateTime"),stored.updateTime);
      if(conflict)return result(400,{error:{status:"FAILED_PRECONDITION"}});
      patchCount++;
      stored={...JSON.parse(options.body),updateTime:new Date(1800000000000+patchCount).toISOString()};
    }
    return stored ? result(200,stored) : result(404,{error:{status:"NOT_FOUND"}});
  });
  if (!editingEnabled) {
    process.env.CHANDA_ADMIN_EMAIL = owner;
    for (const action of ["check", "add", "edit", "remove", "import", "expenses"]) {
      for (const token of [undefined, mockHeader()]) {
        const result = await call("POST", {action, version:"new"}, token);
        assert.equal(result.status, 405);
        assert.equal(result.error, "read_only");
      }
    }
    assert.equal((await call("DELETE")).status, 405);
    assert.equal(patchCount, 0);
    assert.deepEqual((await call("GET")).names, []);
    stored = { updateTime:"v1", fields:{names:{arrayValue:{values:[{stringValue:"ఏ. పరీక్ష"}]}}} };
    assert.deepEqual((await call("GET")).names, ["ఏ. పరీక్ష"]);
    assert.deepEqual((await call("GET")).expenses, []);
    const row = {label:{stringValue:"నమూనా"},amount:{integerValue:"125"},internal:{stringValue:"private"}};
    stored.fields.expenses = {arrayValue:{values:[{mapValue:{fields:row}}]}};
    assert.deepEqual((await call("GET")).expenses, [{label:"నమూనా",amount:125}]);
    row.amount.integerValue = "invalid";
    assert.equal((await call("GET")).status,503);
    assert.equal(patchCount,0);
    return;
  }
  const add={action:"add",name:"ఏ. పరీక్ష",version:"new"};
  delete process.env.CHANDA_ADMIN_EMAIL;
  assert.equal((await call("POST",add,mockHeader())).status,503);
  process.env.CHANDA_ADMIN_EMAIL = owner;
  assert.equal((await call("DELETE")).status,405);
  assert.equal((await call("POST",add)).status,401);
  assert.equal((await call("POST",add,mockHeader(),"text/plain")).status,415);
  assert.deepEqual((await call("GET")).names,[]);
  invalid=true;
  assert.equal((await call("POST",add,mockHeader())).status,401);
  invalid=false;
  firebaseUser={...account,email:"other@example.invalid"};
  assert.equal((await call("POST",{...add,email:owner},mockHeader({email:firebaseUser.email}))).status,403);
  firebaseUser={...account,emailVerified:false};
  assert.equal((await call("POST",add,mockHeader())).status,403);
  firebaseUser=account;
  for (const patch of [{aud:"wrong"},{sub:"other"},{exp:0},{firebase:{sign_in_provider:"password"}},{email_verified:false}]){
    assert.equal((await call("POST",add,mockHeader(patch))).status,403);
  }
  const post=body=>call("POST",body,mockHeader());
  assert.equal((await post({action:"check"})).status,200);
  assert.equal((await post({...add,name:"<b>bad</b>"})).status,400);
  assert.equal(patchCount,0);
  const seed={action:"import",version:"new",entries:["ఏ. పరీక్ష","బి. ఉదాహరణ"]};
  let r=await post(seed);
  assert.equal(r.status,200);
  assert.deepEqual((await call("GET")).names,seed.entries);
  assert.equal((await post({...seed,version:r.version})).status,409);
  assert.equal((await post(add)).status,409);
  assert.equal((await post({action:"remove",index:99,version:r.version})).status,400);
  r=await post({...add,version:r.version,name:"సి. నమూనా"});
  assert.equal(r.names.length,3);
  r=await post({action:"edit",index:2,version:r.version,name:"డి. నమూనా"});
  assert.equal(r.names[2],"డి. నమూనా");
  conflict=true;
  assert.equal((await post({action:"remove",index:1,version:r.version})).status,409);
  conflict=false;
  r=await post({action:"remove",index:1,version:r.version});
  assert.deepEqual(r.names,["ఏ. పరీక్ష","డి. నమూనా"]);
  assert.equal(patchCount,4);
});
