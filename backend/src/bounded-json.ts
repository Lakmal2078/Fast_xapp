// Bounded streaming JSON parsing before materializing request bodies.
export type JsonResult = {ok:true;value:Record<string,unknown>} | {ok:false;status:400|413|415};
export async function readBoundedJson(request: Request, maxBytes: number): Promise<JsonResult> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) return {ok:false,status:400};
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return {ok:false,status:415};
  const encoding=request.headers.get('Content-Encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') return {ok:false,status:415};
  const length=request.headers.get('Content-Length');
  if (length!==null && (!/^\d+$/.test(length) || Number(length)>maxBytes)) return {ok:false,status:413};
  const reader=request.body?.getReader();
  if (!reader) return {ok:false,status:400};
  const buffer=new Uint8Array(maxBytes);
  let used=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done) break;
      if(value.length>maxBytes-used){try {await reader.cancel();} catch {} return {ok:false,status:413};}
      buffer.set(value,used);used+=value.length;
    }
    const parsed:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(buffer.subarray(0,used)));
    if(!parsed || typeof parsed!=='object' || Array.isArray(parsed)) return {ok:false,status:400};
    return {ok:true,value:parsed as Record<string,unknown>};
  } catch {return {ok:false,status:400};}
  finally {buffer.fill(0);reader.releaseLock();}
}
