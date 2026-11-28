const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {gmailCapability}=require('../lib/crm/gmail.ts');
test('ready platform without a mailbox is disconnected, not unprovisioned',()=>{
  const status=gmailCapability(true,true,'disconnected',false);
  assert.equal(status.state,'disconnected');
  assert.match(status.message,/platform setup is ready/);
  assert.match(status.message,/Contacts/);
  assert.match(status.message,/Twilio authorization does not connect Gmail/);
});
test('connection needs a saved grant and does not imply delivery',()=>{
  assert.equal(gmailCapability(true,true,'connected',true).state,'connected');
  assert.match(gmailCapability(true,true,'connected',true).message,/not evidence of email delivery/);
  assert.equal(gmailCapability(true,true,'connected',false).state,'authorization_required');
  for(const state of ['disconnected','revoked','unknown']) assert.equal(gmailCapability(true,true,state,true).state,'disconnected');
});
test('pending consent and reconnect requirements remain explicit',()=>{
  assert.equal(gmailCapability(true,true,'authorizing',false).state,'authorizing');
  assert.equal(gmailCapability(true,true,'authorization_required',true).state,'authorization_required');
});
test('platform setup and production restrictions cannot be bypassed by a stored state',()=>{
  assert.equal(gmailCapability(true,false,'connected',true).state,'setup_required');
  assert.equal(gmailCapability(false,true,'connected',true).state,'blocked');
});
