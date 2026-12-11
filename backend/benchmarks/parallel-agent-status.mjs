// Controlled simulation of two independent D1 calls with identical injected latency.
// This isolates scheduling benefit; it does NOT measure Cloudflare network latency.
import { computeLiveAgentStatus } from '../src/agent-status.ts';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const latencyMs=8, iterations=30, now=5000;
const agent={is_online:1,estimated_minutes:8,active_agents:2,updated_at:1234};
const queue={cnt:2};
const db={prepare(sql){return {async first(){await delay(latencyMs);return sql.includes('COUNT') ? queue : agent;}};}};
async function sequential(){
  const row=await db.prepare('SELECT agent_status').first();
  const depth=(await db.prepare('SELECT COUNT(*)').first()).cnt;
  return {online:row.is_online===1,estimatedMinutes:Math.min(45,row.estimated_minutes+depth),
    queueDepth:depth,activeAgents:row.active_agents,updatedAt:row.updated_at};
}
const samples=[[],[]], methods=[sequential,()=>computeLiveAgentStatus(db,now)];
for(let i=0;i<iterations+5;i++){
  for(const n of i%2 ? [1,0] : [0,1]){
    const start=performance.now(),result=await methods[n](),elapsed=performance.now()-start;
    assert.deepEqual(result,{online:true,estimatedMinutes:10,queueDepth:2,activeAgents:2,updatedAt:1234});
    if(i>=5)samples[n].push(elapsed);
  }
}
function stats(a){a.sort((x,y)=>x-y);return {p50_ms:a[Math.ceil(a.length*.5)-1],p95_ms:a[Math.ceil(a.length*.95)-1]};}
console.log(JSON.stringify({simulation:true,latencyMs,iterations,sequential:stats(samples[0]),parallel:stats(samples[1])}));
