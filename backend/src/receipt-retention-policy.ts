// Offline review classification only. Never deletes an object.
// Snapshot evidence must be independently obtained by an authorized service.
export interface RetentionEvidence {
  path: string;
  uploadedAt: number;
  etag: string;
  referenceState: 'REFERENCED' | 'UNREFERENCED' | 'UNKNOWN';
  uploadState: 'ACTIVE' | 'INACTIVE' | 'UNKNOWN';
  inventoryComplete: boolean;
  checkedAt: number;
}
export function classifyReceiptRetention(e: RetentionEvidence, now: number,
  graceMs = 7 * 24 * 60 * 60 * 1000): 'RETAIN' | 'REVIEW_CANDIDATE' {
  if (!/^receipts\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,128}\/slip\.jpg$/.test(e.path) ||
      typeof e.etag !== 'string' || !e.etag.trim() || e.etag.length > 512 ||
      ![now,e.uploadedAt,e.checkedAt,graceMs].every(Number.isSafeInteger) ||
      graceMs < 7*24*60*60*1000 || e.uploadedAt < 0 ||
      e.checkedAt < e.uploadedAt || e.checkedAt > now || now-e.checkedAt > 5*60*1000 ||
      now-e.uploadedAt < graceMs || !e.inventoryComplete ||
      e.referenceState !== 'UNREFERENCED' || e.uploadState !== 'INACTIVE') return 'RETAIN';
  return 'REVIEW_CANDIDATE';
}
