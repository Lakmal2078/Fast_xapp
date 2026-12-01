import { WorkerEntrypoint } from 'cloudflare:workers';

interface Env {
  STAGING_BROKER_ORIGIN: string;
  STAGING_PROCESSOR_ORIGIN: string;
  STAGING_GOOGLE_IDENTITY: Fetcher;
}

const maximumBytes = 255_000;

// An isolated identity binding must mint audience-specific, short-lived Google
// ID tokens for staging Cloud Run invokers. It receives no receipt content.
async function callPrivateService(env: Env, origin: string, path: string, jpeg?: Uint8Array) {
  if (!/^https:\/\/[a-z0-9-]+\.run\.app$/.test(origin))
    throw new Error('Invalid staging service origin');
  const identity = await env.STAGING_GOOGLE_IDENTITY.fetch('https://identity.internal/id-token', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({audience:origin}),
    signal: AbortSignal.timeout(5_000)
  });
  const token = identity.ok && (await identity.json<{idToken?:string}>())?.idToken;
  if (typeof token !== 'string' || token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
    throw new Error('Staging identity unavailable');
  return fetch(origin+path, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(10_000),
    headers:{Authorization:'Bearer '+token,...(jpeg ? {'Content-Type':'image/jpeg'} : {})},
    ...(jpeg ? {body:new Uint8Array(jpeg).buffer} : {})
  });
}

export default {
  fetch() { return new Response(null,{status:404}); }
};

export class StagingTokenBroker extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/firestore-token' || url.search || request.body)
      return new Response(null,{status:404});
    try {
      const response = await callPrivateService(this.env,this.env.STAGING_BROKER_ORIGIN,'/firestore-token');
      if (!response.ok) throw new Error();
      const token = await response.json<{access_token?:string}>();
      if (typeof token.access_token !== 'string' || !/^\S{1,8192}$/.test(token.access_token))
        throw new Error();
      return Response.json({access_token:token.access_token},{headers:{'Cache-Control':'no-store'}});
    } catch {
      return new Response(null,{status:503});
    }
  }
}

export class StagingReceiptProcessor extends WorkerEntrypoint<Env> {
  async scan(jpeg: Uint8Array): Promise<'CLEAN'|'REJECTED'|'UNKNOWN'> {
    if (!(jpeg instanceof Uint8Array) || jpeg.length < 4 || jpeg.length > maximumBytes) return 'UNKNOWN';
    try {
      const response = await callPrivateService(this.env,this.env.STAGING_PROCESSOR_ORIGIN,'/scan',jpeg);
      const verdict = response.ok && (await response.json<{verdict?:string}>()).verdict;
      return verdict === 'CLEAN' || verdict === 'REJECTED' ? verdict : 'UNKNOWN';
    } catch {
      return 'UNKNOWN';
    }
  }

  async decodeAndReencode(jpeg: Uint8Array, limits: {maxBytes:number}): Promise<Uint8Array> {
    if (!(jpeg instanceof Uint8Array) || jpeg.length < 4 || jpeg.length > maximumBytes ||
        !Number.isSafeInteger(limits.maxBytes) || limits.maxBytes < 4 || limits.maxBytes > maximumBytes)
      throw new Error('Invalid receipt');
    const response = await callPrivateService(this.env,this.env.STAGING_PROCESSOR_ORIGIN,'/decode',jpeg);
    if (!response.ok || response.headers.get('Content-Type') !== 'image/jpeg' || !response.body)
      throw new Error('Receipt encoding unavailable');
    const reader = response.body.getReader();
    const bytes = new Uint8Array(limits.maxBytes);
    let size = 0;
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) return bytes.slice(0,size);
        if (size+value.length > bytes.length) {
          await reader.cancel();
          throw new Error('Prepared receipt is too large');
        }
        bytes.set(value,size);
        size += value.length;
      }
    } finally { reader.releaseLock(); }
  }
}
