// Offline synthetic benchmark; no production records or network.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../migrations/010_transaction_status_index.sql', import.meta.url), 'utf8');
const sql = "SELECT COUNT(*) AS cnt FROM transactions WHERE status IN ('PENDING','PROCESSING')";
const rows = 100000, iterations = 60;
function setup(activePct, indexed) {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<${rows})
    INSERT INTO transactions(reference,type,status,amount,playerId,timestamp)
    SELECT 'TEST-'||n,'DEPOSIT',CASE WHEN n%100<? THEN
      CASE WHEN n%2=0 THEN 'PENDING' ELSE 'PROCESSING' END ELSE 'COMPLETED' END,1000,'synthetic',n FROM seq`).run(activePct);
  if (indexed) db.exec(migration);
  return db;
}
function summary(ms) {
  ms.sort((a,b)=>a-b);
  return {p50_ms:ms[Math.ceil(ms.length*.5)-1],p95_ms:ms[Math.ceil(ms.length*.95)-1]};
}
for (const activePct of [2,20,80]) {
  const dbs = [setup(activePct,false),setup(activePct,true)];
  try {
    const stmts = dbs.map(db=>db.prepare(sql));
    const times = [[],[]];
    const expected = rows*activePct/100;
    for (let i=0;i<iterations+10;i++) {
      // Interleave and alternate order, so neither configuration always runs first.
      for (const n of i%2 ? [1,0] : [0,1]) {
        const start=performance.now();
        const result=stmts[n].get().cnt;
        const elapsed=performance.now()-start;
        assert.equal(result,expected);
        if(i>=10) times[n].push(elapsed);
      }
    }
    const writeTimes=[[],[]];
    for(let i=0;i<10;i++) {
      for(const n of i%2 ? [1,0] : [0,1]) {
        const db=dbs[n], start=performance.now();
        db.exec('BEGIN; UPDATE transactions SET status=CASE WHEN status=\'COMPLETED\' THEN \'PENDING\' ELSE \'COMPLETED\' END WHERE id BETWEEN 1 AND 1000; COMMIT;');
        writeTimes[n].push(performance.now()-start);
      }
    }
    assert.equal(stmts[0].get().cnt,stmts[1].get().cnt);
    const before=summary(times[0]),after=summary(times[1]);
    console.log(JSON.stringify({rows,activePct,iterations,before,after,p50_speedup:before.p50_ms/after.p50_ms,
      update1000Rows:{before:summary(writeTimes[0]),after:summary(writeTimes[1])},
      plans:dbs.map(db=>db.prepare('EXPLAIN QUERY PLAN '+sql).all().map(x=>x.detail))}));
  } finally { dbs.forEach(db=>db.close()); }
}
