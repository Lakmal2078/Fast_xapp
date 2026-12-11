import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { computeLiveAgentStatus } from '../src/agent-status.ts';

test('queue index preserves count and is selected by SQLite', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('schema.sql', 'utf8'));
  db.exec(`INSERT INTO transactions(reference,type,status,amount,playerId,timestamp)
    VALUES ('one','DEPOSIT','PENDING',1000,'a',1),
           ('two','WITHDRAWAL','PROCESSING',1000,'b',2),
           ('three','DEPOSIT','COMPLETED',1000,'a',3)`);
  const sql = "SELECT COUNT(*) AS cnt FROM transactions WHERE status IN ('PENDING','PROCESSING')";
  assert.equal(db.prepare(sql).get().cnt, 2);
  db.exec(readFileSync('migrations/010_transaction_status_index.sql', 'utf8'));
  assert.equal(db.prepare(sql).get().cnt, 2);
  assert.match(db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map(x => x.detail).join(' '), /idx_transactions_status/);
  db.close();
});

test('status reads overlap and failures retain independent defaults', async () => {
  const pending = [];
  const db = { prepare: sql => ({
    first: () => new Promise((resolve, reject) => pending.push({ sql, resolve, reject }))
  }) };
  const result = computeLiveAgentStatus(db, 5000);
  await Promise.resolve();
  assert.equal(pending.length, 2);
  pending.find(p => p.sql.includes('agent_status')).reject(new Error('missing table'));
  pending.find(p => p.sql.includes('COUNT')).resolve({ cnt: 2 });
  assert.deepEqual(await result, {
    online: true, estimatedMinutes: 10, queueDepth: 2, activeAgents: 2, updatedAt: 5000
  });
});

test('status query rejection, synchronous errors and missing rows preserve independent defaults', async () => {
  const agent = {is_online:0, estimated_minutes:12, active_agents:1, updated_at:900};
  const db = (agentFn, queueFn) => ({prepare: sql => {
    const fn = sql.includes('COUNT') ? queueFn : agentFn;
    return {first: fn};
  }});
  const reject = () => { throw new Error('synthetic failure'); };
  assert.deepEqual(await computeLiveAgentStatus(db(()=>agent,reject),5000),
    {online:false,estimatedMinutes:30,queueDepth:0,activeAgents:1,updatedAt:900});
  const defaults={online:true,estimatedMinutes:8,queueDepth:0,activeAgents:2,updatedAt:5000};
  assert.deepEqual(await computeLiveAgentStatus(db(reject,reject),5000),defaults);
  assert.deepEqual(await computeLiveAgentStatus(db(()=>null,()=>null),5000),defaults);
});
