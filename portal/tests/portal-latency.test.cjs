const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
function load(file, mocks) {
  const code=ts.transpileModule(fs.readFileSync(`${__dirname}/../lib/agent/${file}.ts`,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const output={};
  new Function('require','exports',code)(name=>mocks[name]??require(name),output);
  return output;
}
test('concurrent delegated reads isolate grants, generations and mutable cookie stores',async()=>{
  let mints=0, initializations=0;
  const admin={getUserById:async email=>({data:{user:{email}}}),generateLink:async({email})=>({data:{properties:{hashed_token:email}}}),signOut:async()=>{}};
  const api=load('delegatedSession',{
    '@/lib/supabase/serviceClient':{createServiceClient:()=>({auth:{admin}})},
    './unavailable':{authUnreachable:()=>false},
    '@supabase/ssr':{createServerClient:()=>({auth:{setSession:async()=>{initializations++;return {};}}})},
    '@supabase/supabase-js':{createClient:()=>({auth:{verifyOtp:async({token_hash})=>({data:{session:{user:{id:token_hash},access_token:`mock-${++mints}`,refresh_token:'mock'}}})}})},
  });
  const [a,b,c]=await Promise.all(['one','one','two'].map(key=>api.delegatedStoreFor(key,'fixture')));
  assert.equal(mints,2);assert.equal(initializations,2);
  assert.equal(a.client,b.client);assert.notEqual(a.client,c.client);
  a.store.set('example','one');assert.deepEqual(b.store.getAll(),[]);
  await api.forgetDelegatedSession('one');
  const refreshed=await api.delegatedStoreFor('one','fixture');
  assert.notEqual(refreshed.client,a.client);assert.equal(mints,3);
});
