// Real local Hono dispatch + SQLite execution. The same optimized handler runs
// in both variants, so this measures index impact only, not D1 network concurrency.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
const bundled = buildSync({ entryPoints:[new URL('../src/index.ts', import.meta.url).pathname],
  bundle:true, write:false, platform:'neutral', format:'esm' }).outputFiles[0].text;
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(bundled).toString('base64'));
function setup(indexed){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/009_fcm_and_agent_status.sql',import.meta.url),'utf8'));
  sqlite.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<200000)
    INSERT INTO transactions(reference,type,status,amount,playerId,timestamp)
    SELECT 'TEST-'||n,'DEPOSIT',CASE WHEN n%100=0 THEN 'PENDING' WHEN n%100=1 THEN 'PROCESSING' ELSE 'COMPLETED' END,1000,'synthetic',n FROM seq`);
  if(indexed)sqlite.exec(readFileSync(new URL('../migrations/010_transaction_status_index.sql',import.meta.url),'utf8'));
  return sqlite;
}
const databases=[setup(false),setup(true)];
try {
  const bindings=databases.map(sqlite=>({prepare:sql=>({first:async()=>sqlite.prepare(sql).get()})}));
  const samples=[[],[]];
  for(let i=0;i<110;i++){
    for(const n of i%2 ? [1,0] : [0,1]){
      const start=performance.now();
      const response=await worker.request('http://localhost/api/agent-status',{}, {DB:bindings[n]});
      const body=await response.json(), elapsed=performance.now()-start;
      assert.equal(response.status,200); assert.equal(body.queueDepth,4000);
      if(i>=10)samples[n].push(elapsed);
    }
  }
  function stats(a){a.sort((x,y)=>x-y);return {p50_ms:a[49],p95_ms:a[94]};}
  const before=stats(samples[0]),after=stats(samples[1]);
  console.log(JSON.stringify({rows:200000,requests:100,activePct:2,indexOnly:true,before,after,p50_speedup:before.p50_ms/after.p50_ms},null,2));
} finally { databases.forEach(db=>db.close()); }
