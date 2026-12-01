// Separate staging-only entrypoint. Never import or mount the legacy customer API.
// This is application authorization, NOT proof of private network ingress.
import { Hono } from 'hono';
import { firebaseBearer, firestoreFields, receiptApi, type ReceiptBindings } from './private-receipts';
import { createD1RateLimiter, type DistributedRateLimiter } from './distributed-rate-limiter';

export interface StagingReceiptBindings extends ReceiptBindings {
  STAGING_RECEIPT_ACCESS?: string;
  PROVISIONING_ENABLED?: string;
  AI?: unknown;
  KV?: unknown;
}
const uidPattern = /^[A-Za-z0-9_-]{1,128}$/;
const receiptPath = /^\/api\/private-receipts\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}$/;

export interface StagingReceiptWorkerOptions {
  /**
   * Optional custom rate limiter. Injected for tests; production uses
   * shared D1 counters; local memory is only an explicitly injected test double.
   */
  rateLimiter?: DistributedRateLimiter;
  /** Default per-minute request cap per client key when no custom rateLimiter is provided. */
  maxRequestsPerMinute?: number;
}

const DEFAULT_MAX_REQUESTS = 60;

export function createStagingReceiptWorker(project: string, options: StagingReceiptWorkerOptions = {}) {
  const budget = options.maxRequestsPerMinute ?? DEFAULT_MAX_REQUESTS;

  const app = new Hono<{Bindings:StagingReceiptBindings}>();
  app.onError((_error,c)=>c.json({error:'Unavailable'},503));
  app.use('*',async(c,next)=>{
    c.header('Cache-Control','private, no-store');
    c.header('X-Content-Type-Options','nosniff');
    const env=c.env;
    if (!env || env.STAGING_RECEIPT_ACCESS!=='approved-restricted-ingress' ||
        env.FIREBASE_PROJECT_ID!==project || env.FIRESTORE_DATABASE_ID!=='(default)' ||
        env.RECEIPTS_ENABLED!=='true' || env.PROVISIONING_ENABLED!=='false' ||
        !env.DB || !env.RECEIPTS || env.AI!==undefined || env.KV!==undefined)
      return c.json({error:'Unavailable'},503);
    // Exact canonical URL path, method and no query. Never trust forwarded headers.
    const url=new URL(c.req.url);
    if (!receiptPath.test(url.pathname) || url.search ||
        !['GET','PUT'].includes(c.req.method)) return c.json({error:'Not found'},404);
    // Rate limit by CF-Connecting-IP; uid is resolved after token verification below.
    const rateKey = c.req.header('CF-Connecting-IP')?.trim() || 'edge-client';
    let rl;
    try {
      const limiter = options.rateLimiter ?? createD1RateLimiter(env.DB);
      rl = await limiter.checkRateLimit(rateKey, '', budget);
    } catch { return c.json({error:'Rate limit service unavailable'},503); }
    if (!rl.allowed) {
      c.header('Retry-After', '60');
      return c.json({error:'Rate limit exceeded'},429);
    }
    const token=firebaseBearer(c.req.header('Authorization'),project);
    if (!token) return c.json({error:'Access denied'},401);
    try {
      const uid=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub;
      if (typeof uid!=='string' || !uidPattern.test(uid)) return c.json({error:'Access denied'},403);
      // Signed token and current staging allowlist verified by Firestore self-read.
      // All approved testers, including admins, must have a synthetic user profile.
      const profile=await firestoreFields(env,token,'users/'+uid);
      if (profile?.userId?.stringValue!==uid) return c.json({error:'Access denied'},403);
      // receiptApi independently checks the uploader grant or transaction ACL.
      await next();
    } catch { return c.json({error:'Unavailable'},503); }
  });
  app.route('/api/private-receipts',receiptApi);
  return app;
}
export default createStagingReceiptWorker('prime-rainfall-481300-s8');
