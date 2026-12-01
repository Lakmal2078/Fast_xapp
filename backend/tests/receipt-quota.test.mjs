import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { consumeReceiptUploadQuota } from '../src/receipt-quota.ts';

test('quota is isolated by owner and resets on minute/day boundaries without extra rows', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('migrations/003_receipt_upload_quota.sql','utf8'));
  const db = {prepare(sql){return {bind(...args){return {run(){
    return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};
  }};}};}};
  const day = 86_400_000, start = 20_000 * day;
  try {
    for(let minute=0; minute<5; minute++) {
      for(let i=0;i<10;i++) assert.equal(await consumeReceiptUploadQuota(db,'TEST_OWNER',start+minute*60_000),true);
      assert.equal(await consumeReceiptUploadQuota(db,'TEST_OWNER',start+minute*60_000),false);
    }
    assert.equal(await consumeReceiptUploadQuota(db,'TEST_OWNER',start+6*60_000),false);
    assert.equal(await consumeReceiptUploadQuota(db,'TEST_OTHER',start+6*60_000),true);
    assert.equal(await consumeReceiptUploadQuota(db,'TEST_OWNER',start+day),true);
    assert.equal(await consumeReceiptUploadQuota(db,'TEST_OWNER',start),false);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM receipt_upload_quota').get().n,2);
  } finally {sqlite.close();}
});
