// Sanitized security monitoring & abuse counter (Phase 18, hardened Phase 20+).
// Never logs tokens, secrets, plaintext withdrawal codes, or raw customer PII.

// Strict allowlist of permitted event types.
// Any type not in this set is rejected at record() time.
export type SecurityEventType =
  | 'AUTH_DENIED'
  | 'RATE_LIMITED'
  | 'OCR_UNMATCHED'
  | 'SETTLEMENT_CONFLICT'
  | 'DECRYPTION_DENIED'
  | 'REVOCATION_EXECUTED';

const PERMITTED_EVENT_TYPES: ReadonlySet<SecurityEventType> = new Set([
  'AUTH_DENIED',
  'RATE_LIMITED',
  'OCR_UNMATCHED',
  'SETTLEMENT_CONFLICT',
  'DECRYPTION_DENIED',
  'REVOCATION_EXECUTED',
]);

// Strict allowlist of permitted route template strings.
// Raw URL paths (containing customer IDs, UIDs, or query strings) must NEVER appear here.
const PERMITTED_ROUTE_TEMPLATES: ReadonlySet<string> = new Set([
  '/api/status',
  '/api/session',
  '/api/transactions',
  '/api/transactions/page',
  '/api/slips/verify-ocr',
  '/api/slips/upload-url',
  '/api/private-receipts/:uid/:ref',
  '/api/admin/settlement',
  '/api/admin/review',
  '/provisioning/issue',
  '/provisioning/redeem',
  '/provisioning/revoke',
  '/staging/receipts',
]);

// Permitted metadata keys per event type (strict allowlist).
// Keys not in the event-specific set are either redacted (sensitive keys) or dropped.
const PERMITTED_METADATA_KEYS: Readonly<Record<SecurityEventType, ReadonlySet<string>>> = {
  AUTH_DENIED:         new Set(['reason', 'method', 'attemptCount']),
  RATE_LIMITED:        new Set(['windowMs', 'budget', 'remaining']),
  OCR_UNMATCHED:       new Set(['mismatchField', 'attemptCount']),
  SETTLEMENT_CONFLICT: new Set(['conflictType', 'attemptCount', 'epochDelta']),
  DECRYPTION_DENIED:   new Set(['reason', 'keyAlgorithm']),
  REVOCATION_EXECUTED: new Set(['targetType', 'revokedCount']),
};

// Keys that always indicate sensitive data — values replaced with [REDACTED].
const REDACTED_KEY_PATTERN = /token|secret|password|authorization|cookie|securitycode|wrappedkey|ciphertext|plaintext|email|credential|private|key/i;

const MAX_METADATA_KEYS = 8;
const MAX_VALUE_LENGTH = 128;

// Log injection characters: carriage return, newline, NUL, and other C0 controls.
const LOG_INJECTION_PATTERN = /[\r\n\x00-\x1f\x7f]/g;

export interface SanitizedSecurityEvent {
  type: SecurityEventType;
  route: string;
  status: number;
  timestamp: number;
  metadata?: Record<string, string | number | boolean>;
}

/**
 * Sanitizes metadata against a strict per-event-type allowlist.
 *
 * Rules:
 *  - Drops keys whose names are not in the permitted set for this event type.
 *  - Redacts values for keys matching REDACTED_KEY_PATTERN (defence in depth).
 *  - Truncates string values to MAX_VALUE_LENGTH chars.
 *  - Strips log injection characters from string values.
 *  - Accepts at most MAX_METADATA_KEYS keys (additional keys are dropped).
 *  - Accepts only string, number, and boolean values; others are dropped.
 */
export function sanitizeMetadata(
  eventType: SecurityEventType,
  raw?: Record<string, unknown>
): Record<string, string | number | boolean> | undefined {
  if (!raw) return undefined;
  const permittedKeys = PERMITTED_METADATA_KEYS[eventType];
  const clean: Record<string, string | number | boolean> = {};
  let keyCount = 0;

  for (const [k, v] of Object.entries(raw)) {
    if (keyCount >= MAX_METADATA_KEYS) break;

    // Redact sensitive key names regardless of allowlist membership
    if (REDACTED_KEY_PATTERN.test(k)) {
      clean[k] = '[REDACTED]';
      keyCount += 1;
      continue;
    }

    // Drop keys not in the event-specific allowlist
    if (!permittedKeys.has(k)) continue;

    if (typeof v === 'string') {
      // Strip log injection characters and truncate
      clean[k] = v.replace(LOG_INJECTION_PATTERN, '').slice(0, MAX_VALUE_LENGTH);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      clean[k] = v;
    }
    // Silently drop any other types (objects, arrays, null, undefined)
    keyCount += 1;
  }

  return Object.keys(clean).length > 0 ? clean : undefined;
}

export function createSecurityMonitor(
  sink: (event: SanitizedSecurityEvent) => void = (e) => {
    try { console.warn(JSON.stringify(e)); } catch { /* never throw */ }
  },
  clock: () => number = Date.now
) {
  const counts = new Map<SecurityEventType, number>();

  return {
    record(
      type: SecurityEventType,
      route: string,
      status: number,
      metadata?: Record<string, unknown>
    ): SanitizedSecurityEvent | null {
      // Reject unknown event types (strict allowlist)
      if (!PERMITTED_EVENT_TYPES.has(type)) return null;

      // Reject routes not in the template allowlist — prevents raw customer paths from leaking
      if (!PERMITTED_ROUTE_TEMPLATES.has(route)) return null;

      const event: SanitizedSecurityEvent = {
        type,
        route,
        status,
        timestamp: clock(),
        metadata: sanitizeMetadata(type, metadata),
      };
      counts.set(type, (counts.get(type) ?? 0) + 1);
      try {
        sink(event);
      } catch {
        // Sink failures must never propagate; monitoring is best-effort
      }
      return event;
    },
    getCount(type: SecurityEventType): number {
      return counts.get(type) ?? 0;
    },
  };
}

/** Exported for tests only. */
export { PERMITTED_EVENT_TYPES, PERMITTED_ROUTE_TEMPLATES, PERMITTED_METADATA_KEYS };
