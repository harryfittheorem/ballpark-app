#!/usr/bin/env node
// Engineering shell only, isolated PostgreSQL only. No browser endpoint.
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {localSQL,assertUUID}=require(path.resolve(__dirname,'../portal/lib/crm/local.ts'));
async function main(){
 const args=process.argv.slice(2),get=key=>args[args.indexOf(key)+1];
 if(!args.includes('--tenant')||!args.includes('--location'))throw new Error('Supply --tenant and --location UUIDs. Optional --reference UUID and --cleanup.');
 const tenant=assertUUID(get('--tenant')),location=assertUUID(get('--location'));
 const reference=args.includes('--reference')?assertUUID(get('--reference')):null;
 if(args.includes('--cleanup'))await localSQL('SELECT crm_channel_diagnostics_cleanup();');
 const events=await localSQL(`SELECT COALESCE(jsonb_agg(to_jsonb(e)),'[]') FROM (
  SELECT id,created_at,tenant_id,location_id,channel,action,stage,outcome,category,actor_id,system_identity,correlation_id,evidence_id
  FROM crm_channel_diagnostics WHERE tenant_id='${tenant}' AND location_id='${location}'
  ${reference?`AND (correlation_id='${reference}' OR evidence_id='${reference}')`:''}
  ORDER BY created_at DESC,id DESC LIMIT 100) e;`);
 console.log(JSON.stringify(events,null,2));
}
main().catch(()=>{console.error('Private diagnostic query unavailable. Check the isolated profile, UUID scope and migration readiness.');process.exitCode=1;});
