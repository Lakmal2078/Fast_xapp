import test from 'node:test';
import assert from 'node:assert/strict';
import { readBoundedJson } from '../src/bounded-json.ts';

test('bounded JSON rejects oversized streams, wrong media, invalid encoding and non-object input',async()=>{
  const make=(body,extra={})=>new Request('https://synthetic.invalid/',{
    method:'POST',headers:{'Content-Type':'application/json; charset=utf-8',...extra},body,duplex:'half'
  });
  assert.deepEqual(await readBoundedJson(make('{"x":1}'),7),{ok:true,value:{x:1}});
  assert.deepEqual(await readBoundedJson(make('{"x":1}'),6),{ok:false,status:413});
  assert.deepEqual(await readBoundedJson(make('{}',{'Content-Length':'999'}),8),{ok:false,status:413});
  assert.deepEqual(await readBoundedJson(make('{}',{'Content-Type':'text/plain'}),8),{ok:false,status:415});
  assert.deepEqual(await readBoundedJson(make('{}',{'Content-Encoding':'gzip'}),8),{ok:false,status:415});
  for(const body of ['[]','null','1','{"x":',new Uint8Array([123,255,125])])
    assert.deepEqual(await readBoundedJson(make(body),16),{ok:false,status:400});
  let cancelled=false;
  const stream=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(8));controller.enqueue(new Uint8Array(8));},cancel(){cancelled=true;}});
  assert.deepEqual(await readBoundedJson(make(stream),10),{ok:false,status:413});
  assert.equal(cancelled,true);
});
