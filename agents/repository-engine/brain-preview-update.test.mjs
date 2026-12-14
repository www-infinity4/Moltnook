import test from 'node:test';
import assert from 'node:assert/strict';
import {
 checkPreviewPatchPreflight,buildPatch,assertUpdatedPreview,
 PRODUCTION_DEPLOYMENT,PRODUCTION_VERSION,CANDIDATE_VERSION,SOURCE_SHA,
 PREVIEW_ID,PREVIEW_SLUG
} from './brain-preview-update.mjs';
const clock={name:'CLOCK',type:'durable_object_namespace',namespace_id:'a'.repeat(32)};
const production=[clock,{name:'WORK_DB',type:'d1',database_id:'4aa6a463-02c6-48c3-854f-a87c0ca5f41c'},
 {name:'WRITER_OWNER_HASH',type:'plain_text',text:'private-identity-do-not-emit'},
 {name:'BOT_WORK_SECRET',type:'secret_text'}, {name:'BOT_WALLET',type:'service'},
 {name:'MODELS',type:'service'},{name:'WRITER_AI',type:'ai'}];
const active={deployments:[{id:PRODUCTION_DEPLOYMENT,versions:[
 {version_id:PRODUCTION_VERSION,percentage:100}]}]};

const stagedVersion={id:CANDIDATE_VERSION,resources:{script:{etag:'b1c5a2cd8ba30348b5380be91322842b5894dddf035b900f89a10fbe2214c29c'},bindings:[...production,...Array.from({length:6},(_,i)=>({name:"extra"+i,type:"secret_text"})),{name:'WATSON_OWNER_AI_TOKEN',type:'secret_text'},{name:'WATSON_WRITER_PROVIDER',type:'plain_text',text:'watson'}],script_runtime:{compatibility_date:'2026-10-10',compatibility_flags:['fetch_redirect_error','global_fetch_strictly_public']}},annotations:{
 'workers/message':'Verified Brain source from QuantaPhi commit '+SOURCE_SHA
}};
const productionVersion={resources:{bindings:structuredClone(stagedVersion.resources.bindings),script_runtime:{migration_tag:'v1'}}};
const previews=[{id:PREVIEW_ID,slug:PREVIEW_SLUG}];
const env={BRAIN_CANARY_MODE:{type:'plain_text',text:'isolated'},
 CLOCK:{type:'durable_object_namespace',class_name:'BrainClock',namespace_id:'b'.repeat(32)},
 WORK_DB:{type:'d1',database_id:'76deaa98-5d3a-4151-8390-e14d7da87cb3'}};
const original={items:[{id:'a'.repeat(8)+'-aaaa-aaaa-aaaa-'+'a'.repeat(12),
 main_module:'brain-isolated-probe.js',env,compatibility_date:'2026-10-10',compatibility_flags:['fetch_redirect_error','global_fetch_strictly_public'],annotations:{'workers/tag':'bbf3a91'}}]};
const subdomain={enabled:true,previews_enabled:false};
const args={production:active,productionVersion,stagedVersion,previews,
 deployments:original,subdomain};
test('preview gate requires one existing isolated Preview, no public URLs, matching production SHA/DO/D1',()=>{
 const receipt=checkPreviewPatchPreflight(args);
 assert.equal(receipt.previewId,PREVIEW_ID);
 assert.equal(receipt.expectedProductionId,PRODUCTION_DEPLOYMENT);
 assert.ok(!JSON.stringify(receipt).includes('private-identity'));
 for(const [key,value] of [
  ['production',{deployments:[]}],
  ['production',{deployments:[{id:PRODUCTION_DEPLOYMENT,versions:[{version_id:PRODUCTION_VERSION,percentage:99}]}]}],
  ['stagedVersion',{...stagedVersion,id:'00000000-0000-0000-0000-000000000000'}],
  ['subdomain',{enabled:true,previews_enabled:true}],
  ['previews',[...previews,{id:'new',slug:'evil'}]],
  ['deployments',{items:[{...original.items[0],env:{...env,BOT_WALLET:{type:'service'}}}]}]
 ]){
  assert.throws(()=>checkPreviewPatchPreflight({...args,[key]:value}),/preview|source|staged|production/);
 }
 assert.throws(()=>checkPreviewPatchPreflight({...args,deployments:{items:[{
  ...original.items[0],env:{...env,CLOCK:{...env.CLOCK,namespace_id:'a'.repeat(32)}}
 }]}}),/preview/);
});
test('only synthetic pinned read-only preview module may be updated; never send owner credentials or resources',()=>{
 const sample=('export default {fetch(){return new Response("'+
 '__preview__/admission mergedSourceRecognized ownerBlockPreserved source_review_only runnerProgressVerified githubReadTransportVerified'+'")}};\n').repeat(8);
 const patch=buildPatch({js:sample});
 assert.deepEqual(Object.keys(patch).sort(),['annotations','compatibility_date','compatibility_flags','modules']);
 assert.deepEqual(Object.keys(patch.modules[0]).sort(),['content_base64','content_type','name']);
 assert.equal(patch.annotations['workers/commit_sha'],SOURCE_SHA);
 assert.equal(patch.modules[0].name,'brain-isolated-probe.js');
 assert.ok(!JSON.stringify(patch).includes('WRITER_OWNER_HASH'));
 assert.throws(()=>buildPatch({js:'console.log("hello")'}),/synthetic_pink/);
 assert.throws(()=>buildPatch({js:sample,sourceSha:'b'.repeat(40)}),/synthetic_pink/);
});
test('no source-success receipt when preview bindings or production traffic change',()=>{
 const latest={items:[{...original.items[0],id:'b'.repeat(8)+'-bbbb-bbbb-bbbb-'+'b'.repeat(12),
 annotations:{'workers/tag':SOURCE_SHA.slice(0,7),'workers/commit_sha':SOURCE_SHA}}]};
 const receipt=assertUpdatedPreview({before:original,after:latest,
  productionBefore:active,productionAfter:structuredClone(active)});
 assert.equal(receipt.noProductionTrafficChanged,true);
 assert.equal(receipt.isolatedBindingsUnchanged,true);
 assert.ok(!JSON.stringify(receipt).includes('private-identity'));
 assert.throws(()=>assertUpdatedPreview({before:original,after:latest,
  productionBefore:active,productionAfter:{deployments:[]}}),/production_changed/);
 const changed={items:[{...latest.items[0],env:{...env,WRITER_OWNER_HASH:{type:'plain_text',text:'bad'}}}]};
 assert.throws(()=>assertUpdatedPreview({before:original,after:changed,
  productionBefore:active,productionAfter:active}),/bindings_changed/);
 const missing={items:[{...latest.items[0],annotations:{}}]};
 assert.throws(()=>assertUpdatedPreview({before:original,after:missing,
  productionBefore:active,productionAfter:active}),/source_missing/);
});

test('candidate routing flag and isolated readback must be exact; unrelated flags are refused',()=>{
 for(const compatibility_flags of [[],['global_fetch_strictly_public','nodejs_compat']]){
  const staged={...stagedVersion,resources:{...stagedVersion.resources,script_runtime:{compatibility_date:'2026-10-10',compatibility_flags}}};
  assert.throws(()=>checkPreviewPatchPreflight({...args,stagedVersion:staged}),/runtime_unverified/);
  const after={items:[{...original.items[0],compatibility_flags,annotations:{'workers/tag':SOURCE_SHA.slice(0,7),'workers/commit_sha':SOURCE_SHA}}]};
  assert.throws(()=>assertUpdatedPreview({before:original,after,productionBefore:active,productionAfter:active}),/runtime_flags_unverified/);
 }
});

 test('only the exact two phone-staged Watson bindings are accepted, never imported into isolated Preview',()=>{
  assert.doesNotThrow(()=>checkPreviewPatchPreflight(args));
  const baseline=stagedVersion.resources.bindings;
  const reject=list=>assert.throws(()=>checkPreviewPatchPreflight({...args,stagedVersion:{...stagedVersion,resources:{...stagedVersion.resources,bindings:list}}}),/binding_parity/);
  reject(baseline.slice(0,-1));
  reject(baseline.map(b=>b.name==='WATSON_WRITER_PROVIDER'?{...b,text:'original'}:b));
  reject(baseline.map(b=>b.name==='WATSON_OWNER_AI_TOKEN'?{...b,type:'plain_text'}:b));
  reject([...baseline,{name:'UNAPPROVED',type:'secret_text'}]);
  reject(baseline.map(b=>b.name==='CLOCK'?{...b,namespace_id:'c'.repeat(32)}:b));
  reject(baseline.map(b=>b.name==='WORK_DB'?{...b,name:'CLOCK'}:b));
  assert.throws(()=>checkPreviewPatchPreflight({...args,deployments:{items:[{...original.items[0],env:{...env,WATSON_OWNER_AI_TOKEN:{type:'secret_text'}}}]}}),/isolated_preview_binding/);
 });
