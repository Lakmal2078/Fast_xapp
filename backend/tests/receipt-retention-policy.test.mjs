import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyReceiptRetention } from '../src/receipt-retention-policy.ts';

test('offline retention review fails closed for incomplete, stale, active or referenced evidence',()=>{
  const now=1_800_000_000_000, day=86400000;
  const evidence={path:'receipts/TEST_OWNER/TEST_TX/slip.jpg',etag:'SYNTHETIC_ETAG',
    uploadedAt:now-8*day,checkedAt:now-1000,inventoryComplete:true,
    referenceState:'UNREFERENCED',uploadState:'INACTIVE'};
  assert.equal(classifyReceiptRetention(evidence,now),'REVIEW_CANDIDATE');
  for(const patch of [{inventoryComplete:false},{referenceState:'REFERENCED'},{referenceState:'UNKNOWN'},
    {uploadState:'ACTIVE'},{uploadState:'UNKNOWN'},{checkedAt:now-6*60000},{checkedAt:now+1},
    {uploadedAt:now-day},{path:'receipts/../TEST_TX/slip.jpg'},{etag:''}])
    assert.equal(classifyReceiptRetention({...evidence,...patch},now),'RETAIN');
  assert.equal(classifyReceiptRetention(evidence,now,day),'RETAIN');
});
