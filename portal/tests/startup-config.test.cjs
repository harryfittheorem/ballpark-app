const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.join(__dirname,'..');

test('production boot reads plain config and loads routes on demand',async()=>{
  // Either change alone silently adds seconds to every cold start.
  assert.equal(fs.existsSync(path.join(root,'next.config.ts')),false);
  const {default:config}=await import(pathToFileURL(path.join(root,'next.config.mjs')));
  assert.equal(config.experimental.preloadEntriesOnStart,false);
  assert.equal(config.outputFileTracingRoot,root);
});
