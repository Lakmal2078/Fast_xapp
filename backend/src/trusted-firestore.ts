// Server-only Firestore REST adapter. Private broker supplies short-lived Google OAuth tokens.
import type { FirestoreOutboxSink, OutboxRow } from './settlement-outbox';
export interface TrustedFirestoreBindings {
  FIREBASE_PROJECT_ID?: string;
  FIRESTORE_DATABASE_ID?: string;
  FIRESTORE_TOKEN_BROKER?: Fetcher;
}
type Value = { stringValue: string } | { integerValue: string } | { booleanValue: boolean };
type Fields = Record<string, Value>;
type Doc = { name: string; fields: Fields; updateTime: string };
const str = (stringValue: string): Value => ({ stringValue });
const integer = (integerValue: number): Value => ({ integerValue: String(integerValue) });
const id = /^[A-Za-z0-9_-]{1,128}$/;
const value = (fields: Fields, key: string) => fields[key] && Object.values(fields[key])[0];

async function client(env: TrustedFirestoreBindings) {
  if (!env.FIRESTORE_TOKEN_BROKER || !env.FIREBASE_PROJECT_ID || !env.FIRESTORE_DATABASE_ID)
    throw new Error('Trusted Firestore unavailable');
  const tokenResponse = await env.FIRESTORE_TOKEN_BROKER.fetch('https://broker.internal/firestore-token', {method:'POST'});
  if (!tokenResponse.ok) throw new Error('Trusted Firestore unavailable');
  const {access_token} = await tokenResponse.json<{access_token?:string}>();
  if (typeof access_token !== 'string' || !access_token || access_token.length > 8192 || /\s/.test(access_token))
    throw new Error('Trusted Firestore unavailable');
  const root = 'projects/'+env.FIREBASE_PROJECT_ID+'/databases/'+env.FIRESTORE_DATABASE_ID+'/documents';
  const base = 'https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(env.FIREBASE_PROJECT_ID)+
    '/databases/'+encodeURIComponent(env.FIRESTORE_DATABASE_ID)+'/documents';
  const request = (suffix: string, method = 'GET', body?: unknown) => fetch(base+suffix, {
    method, redirect:'error', headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json','Cache-Control':'no-store'},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  });
  return {root,request};
}

export async function attestStoredReceipt(env: TrustedFirestoreBindings, uid: string, tx: string,
  storagePath: string, sha256: string, sizeBytes: number): Promise<void> {
  if (!id.test(uid) || !id.test(tx) || storagePath !== 'receipts/'+uid+'/'+tx+'/slip.jpg' ||
      !/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(sizeBytes) || sizeBytes < 4 || sizeBytes > 255000)
    throw new Error('Invalid receipt attestation');
  const {request} = await client(env);
  const path = '/receipt_attestations/'+uid+'/receipts/'+tx;
  const fields = {userId:str(uid),storagePath:str(storagePath),sha256:str(sha256),
    sizeBytes:integer(sizeBytes),mimeType:str('image/jpeg')};
  const written = await request(path+'?currentDocument.exists=false','PATCH',{fields});
  if (written.ok) return;
  if (![409,412,400].includes(written.status)) throw new Error('Receipt attestation unavailable');
  const existing = await request(path);
  if (!existing.ok) throw new Error('Receipt attestation unavailable');
  const document = await existing.json<Doc>();
  if (!document.fields || Object.keys(fields).some(key => value(document.fields,key) !== value(fields,key)))
    throw new Error('Receipt attestation conflict');
}

export function createFirestoreOutboxSink(env: TrustedFirestoreBindings): FirestoreOutboxSink {
  return { async syncCompletedTransaction(row: OutboxRow, direction: string) {
    if (!id.test(row.owner_uid) || !id.test(row.transaction_id) || !id.test(row.outbox_id) ||
        row.target_status !== 'COMPLETED' || !['DEPOSIT','WITHDRAWAL'].includes(direction) ||
        !row.transaction_version || !row.evidence_id || !Number.isSafeInteger(row.amount_lkr) || row.amount_lkr <= 0)
      throw new Error('Invalid settlement record');
    const {root,request} = await client(env);
    const filter = (fieldPath:string, fieldValue:Value) => ({fieldFilter:{field:{fieldPath},op:'EQUAL',value:fieldValue}});
    const res = await request(':runQuery','POST',{structuredQuery:{
      from:[{collectionId:'transactions'}],
      where:{compositeFilter:{op:'AND',filters:[filter('userId',str(row.owner_uid)),filter('reference',str(row.transaction_id))]}},
      limit:2
    }});
    if (!res.ok) throw new Error('Settlement lookup failed');
    const results = await res.json<{document?:Doc}[]>();
    const docs = results.flatMap(x=>x.document?[x.document]:[]);
    if (docs.length !== 1) throw new Error('Settlement mapping unavailable or ambiguous');
    const doc = docs[0], fields = doc.fields;
    const prefix = root+'/transactions/';
    if (!doc.name.startsWith(prefix) || !id.test(doc.name.slice(prefix.length)) || !doc.updateTime ||
        value(fields,'userId') !== row.owner_uid || value(fields,'reference') !== row.transaction_id ||
        (!fields.amount || !('integerValue' in fields.amount) || fields.amount.integerValue !== String(row.amount_lkr)) || value(fields,'type') !== direction)
      throw new Error('Settlement mapping mismatch');
    if (value(fields,'status') === 'COMPLETED' &&
        value(fields,'settlementVersion') === row.transaction_version &&
        value(fields,'settlementEvidenceId') === row.evidence_id) return;
    if (!['PENDING','PROCESSING'].includes(String(value(fields,'status'))))
      throw new Error('Settlement state conflict');
    // CAS and deterministic notification in one commit; never create missing transactions.
    const notice = root+'/users/'+row.owner_uid+'/notifications/settlement_'+row.outbox_id;
    const commit = await request(':commit','POST',{writes:[
      {update:{name:doc.name,fields:{status:str('COMPLETED'),settlementVersion:str(row.transaction_version),
        settlementEvidenceId:str(row.evidence_id)}},
       updateMask:{fieldPaths:['status','settlementVersion','settlementEvidenceId']},
       updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],
       currentDocument:{updateTime:doc.updateTime}},
      {update:{name:notice,fields:{title:str('Transaction Completed'),message:str('Verified settlement completed for '+row.transaction_id),
        type:str('COMPLETED'),transactionRef:str(row.transaction_id),read:{booleanValue:false}}},
       updateTransforms:[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{exists:false}}
    ]});
    if (!commit.ok) throw new Error('Settlement synchronization failed');
  }};
}
