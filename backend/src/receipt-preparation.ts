import { isBoundedBaselineJpeg } from './jpeg-preflight';

// Trusted isolated codec/scanner contracts, not implementations or attestations.
// Must decode all pixels, enforce size limits, normalize orientation and encode
// a new baseline JPEG. No original metadata may be copied into pixel output.
export interface ReceiptProcessor {
  decodeAndReencode(input: Uint8Array, limits: Readonly<{
    maxBytes: number; maxWidth: number; maxHeight: number; maxPixels: number;
  }>): Promise<Uint8Array>;
  scan(input: Uint8Array): Promise<'CLEAN' | 'REJECTED' | 'UNKNOWN'>;
}
const limits = Object.freeze({maxBytes:255000,maxWidth:2048,maxHeight:2048,maxPixels:4194304});

// Structural preflight has already established safe segment bounds and a
// single scan. Remove APPn and COM segments before the entropy-coded data.
function stripMetadata(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  out.set(bytes.subarray(0,2));
  let p=2, offset=2;
  while (p < bytes.length) {
    const start=p;
    while (bytes[p] === 0xff) p++;
    const marker=bytes[p++];
    if (marker === 0xda) {
      out.set(bytes.subarray(start),offset);
      return out.slice(0,offset+bytes.length-start);
    }
    const end=p+(bytes[p]<<8 | bytes[p+1]);
    if (!(marker>=0xe0 && marker<=0xef) && marker!==0xfe) {
      out.set(bytes.subarray(start,end),offset);
      offset+=end-start;
    }
    p=end;
  }
  throw new Error('Invalid image');
}

// Returns only prepared bytes and their digest; no original bytes or metadata.
// Upload attestation hashes these bytes. The original upload has its own digest.
export async function preparePrivateReceipt(input: Uint8Array, processor: ReceiptProcessor) {
  try {
    if (!(input instanceof Uint8Array) || !isBoundedBaselineJpeg(input)) throw new Error();
    const source = new Uint8Array(input);
    if (await processor.scan(new Uint8Array(source)) !== 'CLEAN') throw new Error();
    const encoded = await processor.decodeAndReencode(source,limits);
    if (!(encoded instanceof Uint8Array) || !isBoundedBaselineJpeg(encoded)) throw new Error();
    const bytes = stripMetadata(encoded);
    if (!isBoundedBaselineJpeg(bytes) || await processor.scan(new Uint8Array(bytes)) !== 'CLEAN') throw new Error();
    const digest = await crypto.subtle.digest('SHA-256',new Uint8Array(bytes).buffer);
    return {bytes,sha256:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
  } catch { throw new Error('Receipt preparation unavailable'); }
}
