import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
const built = buildSync({entryPoints:['src/trusted-firestore.ts'],bundle:true,write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {attestStoredReceipt,createFirestoreOutboxSink} = await import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
const env={FIREBASE_PROJECT_ID:'demo-trusted',FIRESTORE_DATABASE_ID:'test_named',
  FIRESTORE_TOKEN_BROKER:{fetch:async()=>Response.json({access_token:'SYNTHETIC_SERVICE_TOKEN'})}};
const root='projects/demo-trusted/databases/test_named/documents';
const row={outbox_id:'OUTBOX_1',transaction_id:'TXN_SYNTHETIC',owner_uid:'OWNER_1',
  target_status:'COMPLETED',amount_lkr:2000,transaction_version:'v2',evidence_id:'EVIDENCE_1',state:'PENDING',attempts:0};
const str=stringValue=>({stringValue});

test('receipt attestation is create-only, idempotent, and rejects conflicting metadata',async t=>{
  let fields, writes=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer SYNTHETIC_SERVICE_TOKEN');
    assert.match(url,/receipt_attestations\/OWNER_1\/receipts\/TXN_SYNTHETIC/);
    if(opts.method==='PATCH'){
      assert.match(url,/currentDocument.exists=false/);
      if(fields)return new Response(null,{status:412});
      fields=JSON.parse(opts.body).fields;writes++;return Response.json({});
    }
    return Response.json({fields});
  });
  const args=[env,'OWNER_1','TXN_SYNTHETIC','receipts/OWNER_1/TXN_SYNTHETIC/slip.jpg','a'.repeat(64),128];
  await attestStoredReceipt(...args);
  await attestStoredReceipt(...args);
  assert.equal(writes,1);
  await assert.rejects(attestStoredReceipt(...args.slice(0,4),'b'.repeat(64),128),/conflict/);
  await assert.rejects(attestStoredReceipt({...env,FIRESTORE_TOKEN_BROKER:undefined},...args.slice(1)),/unavailable/);
});
test('settlement requires one matching owner/reference/amount/direction and CAS, retry is idempotent',async t=>{
  let commits=0;
  const doc={name:root+'/transactions/DOC_1',updateTime:'2026-01-01T00:00:00Z',
    fields:{userId:str(row.owner_uid),reference:str(row.transaction_id),amount:{integerValue:String(row.amount_lkr)},
      type:str('DEPOSIT'),status:str('PENDING')}};
  let result=[{document:doc}];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer SYNTHETIC_SERVICE_TOKEN');
    if(url.endsWith(':runQuery'))return Response.json(result);
    assert.ok(url.endsWith(':commit'));
    const {writes}=JSON.parse(opts.body);
    assert.equal(writes[0].currentDocument.updateTime,doc.updateTime);
    assert.equal(writes[1].currentDocument.exists,false);
    assert.equal(writes[1].update.name,root+'/users/OWNER_1/notifications/settlement_OUTBOX_1');
    Object.assign(doc.fields,writes[0].update.fields);commits++;
    return Response.json({});
  });
  const sink=createFirestoreOutboxSink(env);
  await sink.syncCompletedTransaction(row,'DEPOSIT');
  await sink.syncCompletedTransaction(row,'DEPOSIT');
  assert.equal(commits,1);
  await assert.rejects(sink.syncCompletedTransaction({...row,owner_uid:'OWNER_2'},'DEPOSIT'),/mismatch/);
  await assert.rejects(sink.syncCompletedTransaction({...row,amount_lkr:3000},'DEPOSIT'),/mismatch/);
  await assert.rejects(sink.syncCompletedTransaction(row,'WITHDRAWAL'),/mismatch/);
  result=[];await assert.rejects(sink.syncCompletedTransaction(row,'DEPOSIT'),/unavailable/);
  result=[{document:doc},{document:doc}];await assert.rejects(sink.syncCompletedTransaction(row,'DEPOSIT'),/ambiguous/);
  assert.equal(commits,1);
});
