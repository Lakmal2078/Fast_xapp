import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';

const bundled = buildSync({entryPoints:['src/staging-google-identity.ts'],bundle:true,
  write:false,platform:'neutral',format:'esm'}).outputFiles[0].text;
const {default: worker} = await import('data:text/javascript;base64,'+Buffer.from(bundled).toString('base64'));

test('staging invocation exchanges a pinned OIDC assertion and restricts the minted token audience', async t => {
  const broker = 'https://synthetic-broker.run.app';
  const processor = 'https://synthetic-processor.run.app';
  let reads=0;
  const env = {
    STAGING_BROKER_ORIGIN:broker,STAGING_PROCESSOR_ORIGIN:processor,
    STAGING_WIF_PROVIDER:'//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/staging/providers/test',
    STAGING_INVOKER_EMAIL:'staging-invoker@demo-fastcash.iam.gserviceaccount.com',
    STAGING_OIDC_ASSERTION:{fetch:async()=>{
      reads++;
      return Response.json({subjectToken:'TEST.ASSERTION.ONLY'});
    }}
  };
  let failMint=false;
  const google=t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (url==='https://sts.googleapis.com/v1/token') {
      assert.equal(init.body.get('audience'),env.STAGING_WIF_PROVIDER);
      assert.equal(init.body.get('subject_token'),'TEST.ASSERTION.ONLY');
      return Response.json({access_token:'TEST_FEDERATED'});
    }
    assert.equal(url,'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+
      encodeURIComponent(env.STAGING_INVOKER_EMAIL)+':generateIdToken');
    assert.equal(init.headers.Authorization,'Bearer TEST_FEDERATED');
    assert.equal(JSON.parse(init.body).audience,broker);
    return failMint ? new Response(null,{status:403}) : Response.json({token:'TEST.GOOGLE.TOKEN'});
  });
  const call=audience=>worker.fetch(new Request('https://identity.internal/id-token',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({audience})
  }),env);

  assert.equal((await call('https://other.run.app')).status,403);
  assert.equal(reads,0);
  assert.equal(google.mock.callCount(),0);
  const issued=await call(broker);
  assert.equal(issued.status,200);
  assert.equal(issued.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await issued.json(),{idToken:'TEST.GOOGLE.TOKEN'});
  failMint=true;
  const denied=await call(broker);
  assert.equal(denied.status,503);
  assert.deepEqual(await denied.json(),{error:'Staging identity unavailable'});
});
