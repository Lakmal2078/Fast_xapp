import { readBoundedJson } from './bounded-json';

interface Env {
  STAGING_OIDC_ASSERTION: Fetcher;
  STAGING_WIF_PROVIDER: string;
  STAGING_INVOKER_EMAIL: string;
  STAGING_BROKER_ORIGIN: string;
  STAGING_PROCESSOR_ORIGIN: string;
}

const jwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const providerPath = /^\/\/iam\.googleapis\.com\/projects\/[0-9]+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/;
const serviceAccount = /^[a-z][a-z0-9-]{4,29}[a-z0-9]@[a-z][a-z0-9-]+\.iam\.gserviceaccount\.com$/;
const options = () => ({redirect:'error' as const,signal:AbortSignal.timeout(5_000)});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const reply = (body: object, status: number) =>
      Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
    if (request.method !== 'POST' || url.pathname !== '/id-token' || url.search)
      return reply({error:'Not found'},404);

    try {
      const parsed = await readBoundedJson(request,512);
      if (parsed.ok === false) return reply({error:'Invalid request'},parsed.status);
      const audience = parsed.value.audience;
      if (typeof audience !== 'string' || !/^https:\/\/[a-z0-9-]+\.run\.app$/.test(audience) ||
          ![env.STAGING_BROKER_ORIGIN,env.STAGING_PROCESSOR_ORIGIN].includes(audience))
        return reply({error:'Audience not permitted'},403);
      if (!providerPath.test(env.STAGING_WIF_PROVIDER) || !serviceAccount.test(env.STAGING_INVOKER_EMAIL))
        throw new Error();

      const assertionResponse = await env.STAGING_OIDC_ASSERTION.fetch('https://identity.internal/subject-token',{
        method:'POST', ...options()
      });
      const assertion = assertionResponse.ok && (await assertionResponse.json<{subjectToken?:string}>()).subjectToken;
      if (typeof assertion !== 'string' || assertion.length > 8192 || !jwt.test(assertion))
        throw new Error();

      const exchange = await fetch('https://sts.googleapis.com/v1/token',{
        method:'POST', ...options(),
        body:new URLSearchParams({
          audience:env.STAGING_WIF_PROVIDER,
          grant_type:'urn:ietf:params:oauth:grant-type:token-exchange',
          requested_token_type:'urn:ietf:params:oauth:token-type:access_token',
          scope:'https://www.googleapis.com/auth/cloud-platform',
          subject_token_type:'urn:ietf:params:oauth:token-type:jwt',
          subject_token:assertion
        })
      });
      const federated = exchange.ok && (await exchange.json<{access_token?:string}>()).access_token;
      if (typeof federated !== 'string' || !/^\S{1,8192}$/.test(federated)) throw new Error();

      const endpoint = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
        encodeURIComponent(env.STAGING_INVOKER_EMAIL) + ':generateIdToken';
      const minted = await fetch(endpoint,{
        method:'POST', ...options(),
        headers:{Authorization:'Bearer '+federated,'Content-Type':'application/json'},
        body:JSON.stringify({audience,includeEmail:true})
      });
      const idToken = minted.ok && (await minted.json<{token?:string}>()).token;
      if (typeof idToken !== 'string' || idToken.length > 8192 || !jwt.test(idToken)) throw new Error();
      return reply({idToken},200);
    } catch {
      return reply({error:'Staging identity unavailable'},503);
    }
  }
};
