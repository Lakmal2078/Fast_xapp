import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isBoundedBaselineJpeg } from '../src/jpeg-preflight.ts';

const jpeg = Buffer.from(readFileSync('tests/fixtures/synthetic-red.b64','utf8'),'base64');
test('baseline receipt preflight rejects marker-only, truncated, oversized and unsupported images', () => {
  assert.equal(isBoundedBaselineJpeg(jpeg), true);
  assert.equal(isBoundedBaselineJpeg(Uint8Array.of(255,216,1,2,255,217)),false);
  assert.equal(isBoundedBaselineJpeg(jpeg.subarray(0,-2)),false);
  assert.equal(isBoundedBaselineJpeg(Buffer.concat([jpeg,Buffer.of(0)])),false);
  assert.equal(isBoundedBaselineJpeg(new Uint8Array(255001)),false);
  const sof = jpeg.indexOf(Buffer.of(0xff,0xc0));
  assert.ok(sof > 0);
  const progressive = Buffer.from(jpeg); progressive[sof+1]=0xc2;
  assert.equal(isBoundedBaselineJpeg(progressive),false);
  const huge = Buffer.from(jpeg); huge.writeUInt16BE(4096,sof+7);
  assert.equal(isBoundedBaselineJpeg(huge),false);
  const invalidLength = Buffer.from(jpeg); invalidLength.writeUInt16BE(65535,sof+2);
  assert.equal(isBoundedBaselineJpeg(invalidLength),false);
});

test('baseline preflight rejects invalid table contents and missing scan selectors',()=>{
  const dqt=jpeg.indexOf(Buffer.of(0xff,0xdb)), dht=jpeg.indexOf(Buffer.of(0xff,0xc4)), sos=jpeg.indexOf(Buffer.of(0xff,0xda));
  assert.ok(dqt>0 && dht>0 && sos>0);
  const zeroQuant=Buffer.from(jpeg);zeroQuant[dqt+5]=0;
  assert.equal(isBoundedBaselineJpeg(zeroQuant),false);
  const invalidCodes=Buffer.from(jpeg);invalidCodes[dht+5]=255;
  assert.equal(isBoundedBaselineJpeg(invalidCodes),false);
  const unknownComponent=Buffer.from(jpeg);unknownComponent[sos+5]=255;
  assert.equal(isBoundedBaselineJpeg(unknownComponent),false);
  const missingTable=Buffer.from(jpeg);missingTable[sos+6]=0x33;
  assert.equal(isBoundedBaselineJpeg(missingTable),false);
});
