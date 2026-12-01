// Fixed, aggregate-only alert payloads; no user IDs, transaction IDs, raw errors,
// URLs, or secrets. An actual durable telemetry source and delivery sink are
// separate deployment decisions. Missing/invalid evidence is itself an alert.
export interface OperationalMetrics {
  checkedAt:number;
  auditFailures:number;
  kmsFailures:number;
  reviewDenials:number;
  rateLimitDenials:number;
  failedOutbox:number;
  pendingRevocations:number;
}
export type AlertCode = 'TELEMETRY_UNAVAILABLE'|'AUDIT_FAILURE'|'KMS_FAILURE'|
  'REVIEW_DENIAL_SPIKE'|'RATE_LIMIT_SPIKE'|'OUTBOX_FAILED'|'REVOCATION_PENDING';
export interface OperationalAlert {code:AlertCode;severity:'CRITICAL'|'WARNING';count:number}
export function assessOperationalAlerts(
  metrics:OperationalMetrics|null,now:number,
  thresholds:Readonly<{reviewDenials:number;rateLimitDenials:number}>
):OperationalAlert[]{
  if (!Number.isSafeInteger(now)||now<0||!metrics||
      !Number.isSafeInteger(metrics.checkedAt)||metrics.checkedAt<0||
      metrics.checkedAt>now||now-metrics.checkedAt>60_000||
      ![metrics.auditFailures,metrics.kmsFailures,metrics.reviewDenials,metrics.rateLimitDenials,
        metrics.failedOutbox,metrics.pendingRevocations].every(v=>Number.isSafeInteger(v)&&v>=0)||
      ![thresholds.reviewDenials,thresholds.rateLimitDenials].every(v=>Number.isSafeInteger(v)&&v>0))
    return [{code:'TELEMETRY_UNAVAILABLE',severity:'CRITICAL',count:1}];
  const alerts:OperationalAlert[]=[];
  const add=(code:AlertCode,severity:OperationalAlert['severity'],count:number,min=1)=>{
    if(count>=min)alerts.push({code,severity,count});
  };
  add('AUDIT_FAILURE','CRITICAL',metrics.auditFailures);
  add('KMS_FAILURE','CRITICAL',metrics.kmsFailures);
  add('OUTBOX_FAILED','CRITICAL',metrics.failedOutbox);
  add('REVOCATION_PENDING','CRITICAL',metrics.pendingRevocations);
  add('REVIEW_DENIAL_SPIKE','WARNING',metrics.reviewDenials,thresholds.reviewDenials);
  add('RATE_LIMIT_SPIKE','WARNING',metrics.rateLimitDenials,thresholds.rateLimitDenials);
  return alerts;
}

// Private review instrumentation uses only these fixed codes. A sink is not a
// substitute for the durable, mandatory decryption audit. Delivery is best effort.
export type PrivateReviewSignal = 'AUDIT_FAILURE'|'KMS_FAILURE'|'REVIEW_DENIED'|'RATE_LIMIT_DENIED'|'REVIEW_ABORTED';
export type PrivateReviewSignalSink = (signal: PrivateReviewSignal) => void;
export function emitPrivateReviewSignal(sink: PrivateReviewSignalSink|undefined, signal: PrivateReviewSignal): void {
  try { sink?.(signal); } catch { /* telemetry failure must not bypass mandatory audit */ }
}
