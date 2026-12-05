const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {gmailCapability,gmailAuthorizationFailure}=require('../lib/crm/gmail.ts');
test('authorization errors identify the stage without exposing provider details',()=>{
  const privateError=new Error('secret-token private Google response');
  assert.match(gmailAuthorizationFailure('identity',privateError),/does not match Expected staff mailbox/);
  assert.match(gmailAuthorizationFailure('token',privateError),/code exchange failed/);
  assert.match(gmailAuthorizationFailure('profile',privateError),/identity could not be verified/);
  for(const stage of ['identity','token','profile','storage','consent']){
    const message=gmailAuthorizationFailure(stage,privateError);
    assert.ok(!message.includes(privateError.message));
    assert.match(message,/No email was read or sent/);
  }
});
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
test('normal connections require platform readiness and do not enable messaging',()=>{
  assert.equal(gmailCapability(true,false,'connected',true).state,'setup_required');
   assert.equal(gmailCapability(false,false,'connected',true).state,'setup_required');
   assert.equal(gmailCapability(false,true,'connected',true).state,'connected');
   assert.match(gmailCapability(false,true,'connected',true).message,/does not enable messaging/);
});
