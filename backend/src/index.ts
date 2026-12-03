import { Hono } from 'hono';
import { receiptApi, type ReceiptBindings } from './private-receipts';
import { provisioningApi, type ProvisionBindings } from './provisioning';
import { customerApi, type Bindings } from './transactions';
import { createD1RateLimiter } from './distributed-rate-limiter';
import { readBoundedJson } from './bounded-json';
import { processSettlementOutbox } from './settlement-outbox';
import { createFirestoreOutboxSink } from './trusted-firestore';
import { computeLiveAgentStatus } from './agent-status';

export interface Env extends ReceiptBindings, ProvisionBindings {
  SETTLEMENT_SYNC_ENABLED?: string;
  AI?: any;
  KV?: KVNamespace;
  DB?: D1Database;
}

const app = new Hono<Bindings>();
app.onError((_error, c) => c.json({ error: "Service unavailable" }, 500));

// ==========================================
// 🤖 Cloudflare Workers AI - Bank Slip OCR (Authenticated)
// ==========================================
const MAX_OCR_IMAGE_BASE64_LENGTH = 5 * 1024 * 1024; // ~5 MB base64 payload limit

customerApi.post('/slips/verify-ocr', async (c) => {
  try {
    const parsedBody = await readBoundedJson(c.req.raw,MAX_OCR_IMAGE_BASE64_LENGTH+4096);
    if (parsedBody.ok === false) return c.json({error:'Invalid request body'},parsedBody.status);
    const body = parsedBody.value;
    if (Object.keys(body).some(key=>!['image_base64','expected_amount','expected_reference'].includes(key)))
      return c.json({error:'Invalid request fields'},400);

    if (body.expected_amount != null && (typeof body.expected_amount !== 'number' ||
        !Number.isSafeInteger(body.expected_amount) || body.expected_amount < 0 || body.expected_amount > 500000))
      return c.json({error:'Invalid expected amount'},400);
    if (body.expected_reference != null && (typeof body.expected_reference !== 'string' ||
        body.expected_reference.length > 128 || /[\x00-\x1f\x7f]/.test(body.expected_reference)))
      return c.json({error:'Invalid expected reference'},400);
    if (!body || typeof body.image_base64 !== 'string' || !body.image_base64.trim()) {
      return c.json({ error: 'image_base64 is required' }, 400);
    }

    if (body.image_base64.length > MAX_OCR_IMAGE_BASE64_LENGTH) {
      return c.json({ error: 'image_base64 exceeds maximum allowed size' }, 413);
    }

    // Clean base64 string
    const base64Data = body.image_base64.replace(/^data:image\/(?:jpeg|png);base64,/, '');
    if (base64Data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Data) || !base64Data)
      return c.json({error:'Invalid base64 image data'},400);
    let binaryData: Uint8Array;
    try {
      binaryData = Uint8Array.from(atob(base64Data), (char) => char.charCodeAt(0));
    } catch {
      return c.json({ error: 'Invalid base64 image data' }, 400);
    }

    const jpeg = binaryData.length >= 4 && binaryData[0]===255 && binaryData[1]===216 &&
      binaryData.at(-2)===255 && binaryData.at(-1)===217;
    const png = binaryData.length >= 24 && [137,80,78,71,13,10,26,10].every((v,i)=>binaryData[i]===v);
    if ((!jpeg && !png) || (body.image_base64.startsWith('data:image/jpeg;') && !jpeg) ||
        (body.image_base64.startsWith('data:image/png;') && !png))
      return c.json({error:'Invalid image'},400);

    // Check for duplicate receipt SHA-256 in D1 attestations if available
    const hashBytes = await crypto.subtle.digest('SHA-256', binaryData);
    const receiptSha256 = Array.from(new Uint8Array(hashBytes), b => b.toString(16).padStart(2, '0')).join('');
    let duplicateWarning: { detected: boolean; existing_reference?: string } = { detected: false };
    if (c.env.DB) {
      try {
        const customer = c.get('customer');
        const existing = await c.env.DB.prepare(
          'SELECT transaction_ref FROM receipt_attestations WHERE owner_uid = ? AND receipt_sha256 = ? LIMIT 1'
        ).bind(customer, receiptSha256).first<{ transaction_ref: string }>();
        if (existing?.transaction_ref) {
          duplicateWarning = { detected: true, existing_reference: existing.transaction_ref };
        }
      } catch {
        // Ignore if receipt_attestations table is not present in minimal local DBs.
      }
    }

    let extractedData = {
      bank: 'Unknown',
      amount: 0,
      reference: '',
      date: '',
      status: 'UNMATCHED',
      confidence: 0,
      raw_text: ''
    };

    // If Cloudflare AI binding is available, execute Llama 3.2 Vision model
    if (c.env.AI) {
      const limiter = createD1RateLimiter(c.env.DB!);
      const customer = c.get('customer');
      if (!(await limiter.checkRateLimit('ocr:customer:'+customer, customer, 5)).allowed ||
          !(await limiter.checkRateLimit('ocr:service', '', 60)).allowed) {
        c.header('Retry-After','60');
        return c.json({error:'OCR request budget exceeded'},429);
      }
      try {
        const aiResponse: any = await c.env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
          image: [...binaryData],
          prompt: `Analyze this bank transfer slip or receipt from Sri Lanka. Extract and return strict JSON with these keys:
          - "bank": (e.g. "BOC", "People's Bank", "Commercial Bank", "Sampath Bank", "iPay", "Unknown")
          - "amount": numeric value transferred
          - "reference": transaction or reference number found on slip
          - "date": date string
          - "is_valid_slip": boolean true/false
          
          Return ONLY valid JSON format.`
        });

        if (typeof aiResponse?.response === 'string' && aiResponse.response.length <= 8192) {
          try {
            const parsed = JSON.parse(aiResponse.response.trim());
            extractedData = {
              bank: typeof parsed.bank === 'string' ? parsed.bank.slice(0,128) : extractedData.bank,
              amount: typeof parsed.amount === 'number' && Number.isFinite(parsed.amount) &&
                parsed.amount >= 0 && parsed.amount <= 500000 ? parsed.amount : 0,
              reference: typeof parsed.reference === 'string' ? parsed.reference.slice(0,128) : '',
              date: typeof parsed.date === 'string' ? parsed.date.slice(0,64) : '',
              status: 'UNMATCHED', // OCR alone cannot verify settlement
              confidence: 0,
              raw_text: ''
            };
          } catch (jsonErr) {
            // Never return unrestricted model output.
          }
        }
      } catch (aiErr: any) {
        console.warn('AI Vision execution failed');
      }
    }

    return c.json({
      success: true,
      data: extractedData,
      duplicate_warning: duplicateWarning,
      receipt_sha256: receiptSha256,
      timestamp: Date.now()
    });
  } catch (err: any) {
    return c.json({ error: 'OCR processing failed' }, 500);
  }
});

app.route('/api/private-receipts', receiptApi);
app.route('/api/provisioning', provisioningApi);
app.route('/api', customerApi);

// Redirect the public root URL to the API health endpoint.
app.get('/', (c) => c.redirect('/api/status', 302));

// Health Check
app.get('/api/status', (c) => {
  c.header('Access-Control-Allow-Origin', '*');
  return c.json({
    status: 'online',
    service: 'Fast Cash Sri Lanka Edge API & AI Engine',
    timestamp: Date.now(),
    features: ['REST_API', 'WORKERS_AI_OCR', 'EDGE_STORAGE', 'AGENT_STATUS', 'FCM_PUSH'],
    version: '1.2.0'
  });
});

// Live Agent Status & Estimated Processing Time (public read-only, CORS-enabled for Webflow)
app.options('/api/agent-status', (c) => {
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Accept, Content-Type');
  return c.body(null, 204);
});

app.get('/api/agent-status', async (c) => {
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Cache-Control', 'public, max-age=15');
  const status = await computeLiveAgentStatus(c.env.DB);
  return c.json(status);
});

// Disabled until an isolated token broker and scheduled trigger are explicitly configured.
export async function runScheduledSettlement(_controller: ScheduledController, env: Env): Promise<void> {
  if (env.SETTLEMENT_SYNC_ENABLED !== 'true') return;
  if (!env.DB || !env.FIRESTORE_TOKEN_BROKER || !env.FIREBASE_PROJECT_ID || !env.FIRESTORE_DATABASE_ID)
    throw new Error('Settlement sync configuration unavailable');
  await processSettlementOutbox(env.DB, createFirestoreOutboxSink(env));
}

export default Object.assign(app, {scheduled: runScheduledSettlement});
