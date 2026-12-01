import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryRateLimiter, createDurableObjectsRateLimiterStub, createD1RateLimiter } from '../src/distributed-rate-limiter.ts';

test('memory rate limiter: allows requests within budget', async () => {
  const limiter = createMemoryRateLimiter({ windowMs: 60_000 });
  const r1 = await limiter.checkRateLimit('ip-A', 'uid1', 3);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 2);

  const r2 = await limiter.checkRateLimit('ip-A', 'uid1', 3);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 1);

  const r3 = await limiter.checkRateLimit('ip-A', 'uid1', 3);
  assert.equal(r3.allowed, true);
  assert.equal(r3.remaining, 0);
});

test('memory rate limiter: denies at quota boundary', async () => {
  const limiter = createMemoryRateLimiter({ windowMs: 60_000 });
  for (let i = 0; i < 5; i++) await limiter.checkRateLimit('ip-B', 'u', 5);
  const over = await limiter.checkRateLimit('ip-B', 'u', 5);
  assert.equal(over.allowed, false);
  assert.equal(over.remaining, 0);
});

test('memory rate limiter: different keys are independent', async () => {
  const limiter = createMemoryRateLimiter({ windowMs: 60_000 });
  for (let i = 0; i < 2; i++) await limiter.checkRateLimit('ip-C', 'u', 2);
  // ip-C exhausted; ip-D should still be allowed
  const dResult = await limiter.checkRateLimit('ip-D', 'u', 2);
  assert.equal(dResult.allowed, true);
  const cResult = await limiter.checkRateLimit('ip-C', 'u', 2);
  assert.equal(cResult.allowed, false);
});

test('memory rate limiter: window reset allows new requests', async () => {
  // Window is long enough that r2 is always denied, and short enough that the reset wait is cheap.
  const limiter = createMemoryRateLimiter({ windowMs: 50 });
  const r1 = await limiter.checkRateLimit('ip-E', 'u', 1);
  assert.equal(r1.allowed, true);
  // Exhaust
  const r2 = await limiter.checkRateLimit('ip-E', 'u', 1);
  assert.equal(r2.allowed, false);
  // Wait for window to expire then try again
  await new Promise(resolve => setTimeout(resolve, 80));
  const r3 = await limiter.checkRateLimit('ip-E', 'u', 1);
  assert.equal(r3.allowed, true, 'should be allowed after window reset');
});

test('memory rate limiter: evicts when maxTrackedKeys is reached', async () => {
  const limiter = createMemoryRateLimiter({ windowMs: 60_000, maxTrackedKeys: 3 });
  // Fill 3 buckets
  for (let i = 0; i < 3; i++) {
    await limiter.checkRateLimit(`ip-evict-${i}`, 'u', 10);
  }
  // Adding a 4th should evict the oldest (ip-evict-0) and allow the new key
  const r = await limiter.checkRateLimit('ip-evict-new', 'u', 10);
  assert.equal(r.allowed, true);
});

test('memory rate limiter: rejects invalid key (too long)', async () => {
  const limiter = createMemoryRateLimiter();
  const r = await limiter.checkRateLimit('x'.repeat(300), 'u', 10);
  assert.equal(r.allowed, false);
});

test('memory rate limiter: rejects invalid budget (< 1)', async () => {
  const limiter = createMemoryRateLimiter();
  const r = await limiter.checkRateLimit('ip-F', 'u', 0);
  assert.equal(r.allowed, false);
});

test('DO stub: fails closed when stub fetch throws', async () => {
  const stub = createDurableObjectsRateLimiterStub({
    async fetch() { throw new Error('DO unavailable'); },
  });
  const r = await stub.checkRateLimit('key', 'uid', 60);
  assert.equal(r.allowed, false);
  assert.equal(r.remaining, 0);
});

test('DO stub: fails closed when stub returns non-OK', async () => {
  const stub = createDurableObjectsRateLimiterStub({
    async fetch() { return new Response(null, { status: 503 }); },
  });
  const r = await stub.checkRateLimit('key', 'uid', 60);
  assert.equal(r.allowed, false);
});

test('DO stub: delegates to stub and returns result', async () => {
  const stub = createDurableObjectsRateLimiterStub({
    async fetch(_url, init) {
      const body = JSON.parse(init.body);
      assert.equal(body.key, 'ip-G');
      assert.equal(body.budget, 10);
      return Response.json({ allowed: true, remaining: 9 });
    },
  });
  const r = await stub.checkRateLimit('ip-G', 'uid', 10);
  assert.equal(r.allowed, true);
  assert.equal(r.remaining, 9);
});

test('D1 rate limiter shares atomic counters, resets windows and preserves active limits',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {readFileSync}=await import('node:fs');
  const {createSqliteD1}=await import('./fixtures/d1-sqlite-mock.mjs');
  const sqlite=new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync('migrations/007_distributed_rate_limits.sql','utf8'));
    let now=120000;
    const a=createD1RateLimiter(createSqliteD1(sqlite),{clock:()=>now});
    const b=createD1RateLimiter(createSqliteD1(sqlite),{clock:()=>now});
    const result=await Promise.all(Array.from({length:20},(_,i)=>(i%2?a:b).checkRateLimit('synthetic-ip','',5)));
    assert.equal(result.filter(r=>r.allowed).length,5);
    assert.equal((await b.checkRateLimit('synthetic-ip','',5)).allowed,false);
    assert.equal((await a.checkRateLimit('different-ip','',5)).allowed,true);
    now+=60000;
    assert.equal((await b.checkRateLimit('synthetic-ip','',5)).remaining,4);
    now+=120000;
    await a.checkRateLimit('new-ip','',5);
    assert.equal(sqlite.prepare('SELECT count(*) n FROM edge_rate_limits').get().n,1);
  } finally {sqlite.close();}
});
